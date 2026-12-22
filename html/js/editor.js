// ============================================================
// editor.js — Edición interactiva del grid en el canvas
// Click para añadir/quitar notas; arrastre para ajustar duración;
// arrastrar el borde de inicio/fin de una nota (cursor ↔) para redimensionarla;
// Ctrl+Click para editar velocity.
// Depende de: state.js, piano-roll.js
// ============================================================

import { state } from './state.js';
import { historyPush } from './history.js';
import { drawPianoRollWithPlayhead } from './piano-roll.js';
import { drawVelocityLane } from './velocity-lane.js';
import { drawTimelineRuler, _updateAbBtn } from './timeline-ruler.js';
import { tabMarkDirty } from './tabs.js';
import { motorForNote, _mmSaveToStorage, _renderMotorMapPanelRows, _renderMotorMapRows,
         velGridToEsp32, velEsp32ToGrid, velMaxGridForNote } from './motor-map.js';
import { canvas } from './dom-refs.js';
import { performHarmonicAnalysisFromGrid } from './harmonic.js';
import { drawChordRow } from './chord-row.js';

// ── Debounce del análisis armónico ────────────────────────────
// El análisis armónico (Krumhansl-Kessler + detección de acordes) es costoso
// en grids grandes. Tras una ráfaga de ediciones (drag, paste masivo) lo
// lanzamos UNA sola vez, 300ms después del último cambio. El piano roll se
// redibuja siempre de inmediato; solo se difieren el análisis y el chord row.
const HARMONIC_DEBOUNCE_MS = 300;

// Callback nombrado del módulo (no closure): lee state fresco al ejecutarse,
// evitando retener referencias obsoletas.
function _runHarmonicAnalysis() {
    state._harmonicDebounceTimer = null;
    if (!state.gridData || Object.keys(state.gridData.cells).length === 0) {
        // Grid vacío: limpiar el chord row y los segmentos.
        state.currentHarmonicSegments = [];
        state.currentFusedSegments    = [];
        state.currentPhraseSegments   = [];
        const chordRow = document.getElementById('chordRowContainer');
        if (chordRow) chordRow.innerHTML = '';
        return;
    }
    const analysis = performHarmonicAnalysisFromGrid();
    if (!analysis) return;
    state.currentHarmonicSegments = analysis.segments;
    state.currentFusedSegments    = analysis.fusedSegments;
    state.currentPhraseSegments   = analysis.phraseSegments;
    state.currentKey = analysis.key.tonic + (analysis.key.mode === 'minor' ? 'm' : '');

    // Respetar el nivel de vista activo (pasos / acordes / frases / respiración).
    const level = document.getElementById('viewLevelSelect')?.value || 'acordes';
    let segs = state.currentHarmonicSegments;
    if (level === 'acordes'     && state.currentFusedSegments.length)  segs = state.currentFusedSegments;
    else if (level === 'frases' && state.currentPhraseSegments.length) segs = state.currentPhraseSegments;
    else if (level === 'respiración' && state.breathingSegments.length) segs = state.breathingSegments;
    else if (state.currentFusedSegments.length)                        segs = state.currentFusedSegments;

    drawChordRow(segs, analysis.key);
}

/**
 * Programa el análisis armónico tras 300ms, cancelando cualquier análisis
 * pendiente de la ráfaga actual. El timer se guarda en state para poder
 * cancelarlo sin closures que retengan refs obsoletas. Exportada para que
 * otros módulos (y los tests) puedan reutilizar el debounce.
 */
export function scheduleHarmonicAnalysis() {
    if (state._harmonicDebounceTimer !== null) {
        clearTimeout(state._harmonicDebounceTimer);
    }
    state._harmonicDebounceTimer = setTimeout(_runHarmonicAnalysis, HARMONIC_DEBOUNCE_MS);
}

// ---- Gesto del ratón en curso ----
// El botón se pulsa (mousedown) y hasta moverse más de _DRAG_PX no se sabe si
// es un clic o un arrastre. Clic → crear/borrar nota (o deseleccionar).
// Arrastre → desde hueco vacío: selección por rectángulo (Mayús añade) o, en
// modo dibujo, crear una nota larga; desde una nota: moverla (y seleccionarla).
const _DRAG_PX = 4;
let _press   = null;    // { x, y, cell, noteKey, shift } desde mousedown hasta decidir
let _drawing = null;    // { note, startStep, curStep } nota larga en creación (modo dibujo)
let _drawMode = false;  // modo dibujo (tecla B / botón ✏)
let _selBase = new Set();  // selección previa que se conserva al arrastrar con Mayús

// ---- Estado de selección rectangular ----
let _selActive    = false;
let _selCells     = new Set();   // "note,step" seleccionados
let _selDragging  = false;
let _selDragStart = null;        // { step, rowIndex }
let _selDragEnd   = null;        // { step, rowIndex }

// ---- Estado de movimiento de la selección (arrastre) ----
let _movingSel     = false;
let _moveStart     = null;       // { step, rowIndex } donde empezó el arrastre
let _moveSnapshot  = null;       // [{ note, step, duration, velocity }] de las celdas seleccionadas al iniciar
let _moveDelta     = null;       // { dStep, dRow } aplicado en la última previsualización
let _moveGridBak   = null;       // clon de gridData.cells antes del arrastre (para history y restaurar colisiones)
let _moveTotalBak  = 0;          // totalSteps antes del arrastre
let _moveHistBak   = null;       // { cells, totalSteps } justo antes de ESTE arrastre (para history)

// Sesión de movimiento: mientras la misma selección se sigue moviendo (arrastres
// o flechas seguidos, sin otras ediciones entre medias), se coloca siempre desde
// el grid de ANTES del primer movimiento. Así una nota que la selección pisa al
// pasar reaparece cuando se aparta, en lugar de borrarse.
let _moveSession   = null;       // { gridBak, totalBak, snapshot, dStep, dRow, sig }

// ---- Estado de redimensionado de una nota (arrastre de su borde inicio/fin) ----
// { note, edge:'start'|'end', origStep, origEnd, velocity, minStart, maxEnd,
//   curStart, curEnd, gridBak, totalBak }
let _resizing = null;

// ---- Coordenadas ----

// Posición del ratón en píxeles del canvas, SIN clamp (puede salir del canvas)
function _mouseXY(e) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: (e.clientX - rect.left) * (canvas.width  / rect.width),
        y: (e.clientY - rect.top)  * (canvas.height / rect.height),
    };
}

// Coordenadas clamped al canvas (para arrastres que salen del borde)
function _coordsFromEvent(e) {
    const rect   = canvas.getBoundingClientRect();
    const mouseX = (e.clientX - rect.left) * (canvas.width  / rect.width);
    const mouseY = (e.clientY - rect.top)  * (canvas.height / rect.height);
    return {
        step:     Math.max(0, Math.min(state.totalSteps - 1,    Math.floor(mouseX / state.stepWidth))),
        rowIndex: Math.max(0, Math.min(state.noteRows.length - 1, Math.floor(mouseY / state.rowHeight))),
    };
}

function _cellFromEvent(e) {
    const rect   = canvas.getBoundingClientRect();
    const mouseX = (e.clientX - rect.left) * (canvas.width  / rect.width);
    const mouseY = (e.clientY - rect.top)  * (canvas.height / rect.height);
    const step     = Math.floor(mouseX / state.stepWidth);
    const rowIndex = Math.floor(mouseY / state.rowHeight);
    if (rowIndex < 0 || rowIndex >= state.noteRows.length) return null;
    if (step  < 0 || step  >= state.totalSteps)            return null;
    return { step, note: state.noteRows[rowIndex], rowIndex };
}

// ---- Operaciones sobre celdas ----

function toggleCell(step, note) {
    historyPush();
    const key = `${note},${step}`;
    if (state.gridData.cells[key]) {
        delete state.gridData.cells[key];
    } else {
        state.gridData.cells[key] = { duration: 1, velocity: 40 };
    }
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    scheduleHarmonicAnalysis();
}

function setNoteDuration(step, note, newDuration) {
    const key = `${note},${step}`;
    if (state.gridData.cells[key]) {
        state.gridData.cells[key].duration = Math.max(1, newDuration);
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
        scheduleHarmonicAnalysis();
    }
}

function editVelocity(step, note) {
    const key = `${note},${step}`;
    if (!state.gridData.cells[key]) return;

    // Mostrar en escala ESP32 (1-100), la misma del Motor Map. El grid guarda 0-127.
    const cur = velGridToEsp32(state.gridData.cells[key].velocity);

    // Tooltip inline: pequeño input flotante sobre el canvas, evita bloquear el hilo
    const existing = document.getElementById('_velTooltip');
    if (existing) existing.remove();

    const rect  = canvas.getBoundingClientRect();
    const x     = rect.left + step * state.stepWidth * (rect.width / canvas.width);
    const rowIdx = state.noteRows.indexOf(note);
    const y     = rect.top + rowIdx * state.rowHeight * (rect.height / canvas.height);

    const tip = document.createElement('div');
    tip.id    = '_velTooltip';
    Object.assign(tip.style, {
        position: 'fixed', zIndex: 9999,
        left: `${Math.min(x, window.innerWidth - 120)}px`,
        top:  `${Math.max(y - 36, 4)}px`,
        background: '#1a1a30', border: '1px solid #6688cc',
        borderRadius: '6px', padding: '4px 8px',
        display: 'flex', alignItems: 'center', gap: '6px',
        fontSize: '12px', color: '#ddeeff', boxShadow: '0 2px 8px #0008'
    });
    tip.innerHTML = `<span style="opacity:.7">vel</span>
        <input id="_velInput" type="number" min="0" max="100" value="${cur}"
               style="width:52px;background:#0e0e1e;color:#ddeeff;border:1px solid #3a3a5a;
                      border-radius:4px;padding:2px 4px;font-size:12px;text-align:center;">
        <span style="opacity:.5;font-size:10px">↵</span>`;
    document.body.appendChild(tip);

    const input = document.getElementById('_velInput');
    input.select();

    // Listener de "click fuera" (se registra con retardo para no auto-cerrarse
    // con el mismo mousedown que abrió el tooltip).
    let _outside = null;

    // Cierre único: quita el listener global y elimina el tooltip. Idempotente.
    const close = () => {
        if (_outside) { document.removeEventListener('mousedown', _outside); _outside = null; }
        tip.remove();
    };

    const commit = () => {
        const val = parseInt(input.value);   // el usuario teclea en escala ESP32 1-100
        if (!isNaN(val)) {
            historyPush();
            // Convertir a escala grid y acotar al velMax del motor de esta nota,
            // para no rebasar el límite físico del solenoide.
            const vGrid = velEsp32ToGrid(val);
            state.gridData.cells[key].velocity = Math.min(vGrid, velMaxGridForNote(note));
            drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
            drawVelocityLane();   // no-op interno si el carril está oculto (velLaneActive)
        }
        close();
    };

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); commit(); }
        else if (e.key === 'Escape') { e.preventDefault(); close(); }   // cancelar sin aplicar
    });

    // Click fuera del tooltip → aplica y cierra.
    setTimeout(() => {
        _outside = (ev) => { if (!tip.contains(ev.target)) commit(); };
        document.addEventListener('mousedown', _outside);
    }, 50);
}

// ---- Manejadores de eventos del canvas ----

function _toggleMotorMute(note) {
    const entry = motorForNote(note);
    if (!entry) return;
    entry.muted = !entry.muted;
    _mmSaveToStorage();
    _renderMotorMapPanelRows();
    _renderMotorMapRows();
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
}

/** Clave "nota,paso" de la nota que ocupa (step, note), o null si es un hueco. */
function _noteKeyAt(step, note) {
    const prefix = `${note},`;
    for (const [key, cell] of Object.entries(state.gridData.cells)) {
        if (!key.startsWith(prefix)) continue;
        const start = parseInt(key.slice(prefix.length));
        if (step >= start && step < start + (cell.duration || 1)) return key;
    }
    return null;
}

function _onMouseDown(e) {
    if (e.button !== 0) return;
    const cell = _cellFromEvent(e);
    if (!cell) return;

    if (e.altKey) {
        e.preventDefault();
        _toggleMotorMute(cell.note);
        return;
    }

    if (e.ctrlKey) {
        editVelocity(cell.step, cell.note);
        return;
    }

    // Borde de inicio/fin de una nota → redimensionarla
    const edge = _edgeHit(e);
    if (edge) {
        _startResize(edge);
        e.preventDefault();
        return;
    }

    // Aún no se sabe si es clic o arrastre: se decide en mousemove / mouseup
    _press = { x: e.clientX, y: e.clientY, cell, noteKey: _noteKeyAt(cell.step, cell.note), shift: e.shiftKey };
    e.preventDefault();
}

/** El ratón se ha movido lo bastante desde mousedown: empezar el arrastre que toque. */
function _beginDrag(e) {
    const p = _press;
    _press = null;

    // Modo dibujo y hueco vacío → nota larga en la fila de partida
    if (_drawMode && !p.noteKey) {
        _drawing = { note: p.cell.note, startStep: p.cell.step, curStep: p.cell.step };
        _updateDraw(e);
        return;
    }

    // Desde una nota → moverla. Si no estaba seleccionada, pasa a ser la selección
    // (con Mayús se añade a la que hubiera) y se mueve todo lo seleccionado.
    if (p.noteKey) {
        if (!_selCells.has(p.noteKey)) {
            if (!p.shift) _selCells = new Set();
            _selCells.add(p.noteKey);
            _selActive = true;
            _updateFragmentButtons();
        }
        _movingSel    = true;
        canvas.style.cursor = 'move';   // ✥ mientras se arrastra
        _moveStart    = { step: p.cell.step, rowIndex: p.cell.rowIndex };
        _moveDelta    = { dStep: 0, dRow: 0 };
        // Grid de partida de la sesión (restaura las notas pisadas) y estado
        // actual (un único punto de historia para este arrastre).
        _beginMoveSession();
        _moveHistBak  = { cells: _cloneCells(state.gridData.cells), totalSteps: state.totalSteps };
        return;
    }

    // Desde un hueco vacío → rectángulo de selección (Mayús: se añade a la actual)
    _selBase      = p.shift ? new Set(_selCells) : new Set();
    _selDragging  = true;
    _selDragStart = { step: p.cell.step, rowIndex: p.cell.rowIndex };
    _selDragEnd   = _coordsFromEvent(e);
}

/** Mousedown + mouseup sin arrastrar: el clic de siempre. */
function _click(p) {
    if (p.shift) {
        // Mayús + clic en una nota: añadirla o quitarla de la selección
        if (!p.noteKey) return;
        if (_selCells.has(p.noteKey)) _selCells.delete(p.noteKey); else _selCells.add(p.noteKey);
        _selActive = _selCells.size > 0;
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
        _updateFragmentButtons();
        return;
    }
    // Con selección activa → deseleccionar (sin crear ni borrar notas)
    if (_selActive) { selectionClear(); return; }
    toggleCell(p.cell.step, p.cell.note);
}

// ---- Modo dibujo: crear una nota larga arrastrando (con previsualización) ----

/** Activa / desactiva el modo dibujo (tecla B o botón ✏ de la barra). */
export function toggleDrawMode(force) {
    _drawMode = typeof force === 'boolean' ? force : !_drawMode;
    canvas.classList.toggle('draw-mode', _drawMode);
    document.getElementById('drawModeBtn')?.classList.toggle('btn-active', _drawMode);
    return _drawMode;
}

export function isDrawMode() { return _drawMode; }

function _updateDraw(e) {
    const step = _coordsFromEvent(e).step;
    if (step === _drawing.curStep && e.type !== 'mousedown') return;
    _drawing.curStep = step;
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
}

function _finishDraw() {
    const d = _drawing;
    _drawing = null;
    const start    = Math.min(d.startStep, d.curStep);
    const duration = Math.abs(d.curStep - d.startStep) + 1;
    historyPush();
    const key = `${d.note},${start}`;
    state.gridData.cells[key] = { duration, velocity: state.gridData.cells[key]?.velocity || 40 };
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    scheduleHarmonicAnalysis();
    tabMarkDirty();
}

/** ¿La celda (step,note) pertenece a una nota seleccionada (incluyendo su duración)? */
function _cellInSelection(step, note) {
    for (const key of _selCells) {
        const [noteStr, stepStr] = key.split(',');
        if (parseInt(noteStr) !== note) continue;
        const start = parseInt(stepStr);
        const dur   = state.gridData.cells[key]?.duration || 1;
        if (step >= start && step < start + dur) return true;
    }
    return false;
}

/** Snapshot de las celdas seleccionadas (datos + posición) para mover desde un origen estable. */
function _snapshotSelection() {
    const snap = [];
    for (const key of _selCells) {
        const [noteStr, stepStr] = key.split(',');
        const cell = state.gridData.cells[key];
        if (!cell) continue;
        snap.push({ note: parseInt(noteStr), step: parseInt(stepStr), duration: cell.duration, velocity: cell.velocity });
    }
    return snap;
}

function _cloneCells(cells) {
    const out = {};
    for (const [k, v] of Object.entries(cells)) out[k] = { ...v };
    return out;
}

/** Huella del grid + selección: si cambia, hubo otra edición y la sesión acaba. */
function _moveSig() {
    return state.totalSteps + '|' + [..._selCells].join(';') + '|' + JSON.stringify(state.gridData.cells);
}

/**
 * Continúa la sesión de movimiento si nada ha cambiado desde el último
 * movimiento; si no, empieza una nueva desde el grid actual. Deja listos
 * _moveGridBak, _moveTotalBak y _moveSnapshot (posiciones de partida).
 */
function _beginMoveSession() {
    if (!_moveSession || _moveSession.sig !== _moveSig()) {
        _moveSession = {
            gridBak:  _cloneCells(state.gridData.cells),
            totalBak: state.totalSteps,
            snapshot: _snapshotSelection(),
            dStep: 0, dRow: 0, sig: null,
        };
    }
    _moveGridBak  = _moveSession.gridBak;
    _moveTotalBak = _moveSession.totalBak;
    _moveSnapshot = _moveSession.snapshot;
}

/** Guarda el desplazamiento total aplicado y la huella resultante. */
function _endMoveSession(dStep, dRow) {
    _moveSession.dStep = dStep;
    _moveSession.dRow  = dRow;
    _moveSession.sig   = _moveSig();
}

/**
 * Clampa (dStep, dRow) para que NINGUNA nota del snapshot se salga del grid:
 * por la izquierda (step >= 0) y por los bordes de noteRows (índice válido).
 * Por la derecha el grid se amplía, así que no se limita. Devuelve el delta corregido.
 */
function _clampMoveDelta(dStep, dRow) {
    let minStep = Infinity, minRow = Infinity, maxRow = -Infinity;
    for (const s of _moveSnapshot) {
        const row = state.noteRows.indexOf(s.note);
        minStep = Math.min(minStep, s.step);
        minRow  = Math.min(minRow,  row);
        maxRow  = Math.max(maxRow,  row);
    }
    if (minStep + dStep < 0)                         dStep = -minStep;
    if (minRow + dRow < 0)                           dRow  = -minRow;
    if (maxRow + dRow > state.noteRows.length - 1)   dRow  = state.noteRows.length - 1 - maxRow;
    return { dStep, dRow };
}

/**
 * Reconstruye el grid desde el backup íntegro y coloca la selección desplazada
 * (dRow filas, dStep pasos), sobrescribiendo colisiones. Partir SIEMPRE del backup
 * garantiza que las notas pisadas en un frame reaparezcan si el arrastre las libera.
 * Reconstruye _selCells con las claves nuevas. No persiste history.
 */
function _applyMoveFromSnapshot(dStep, dRow) {
    // 1. Restaurar el grid íntegro (incluye las notas no seleccionadas y las que
    //    pudieran haber sido pisadas en una previsualización anterior).
    state.gridData.cells = {};
    for (const [k, v] of Object.entries(_moveGridBak)) state.gridData.cells[k] = { ...v };
    state.totalSteps = _moveTotalBak;

    // 2. Quitar las celdas que la selección ocupaba en su posición original.
    for (const s of _moveSnapshot) delete state.gridData.cells[`${s.note},${s.step}`];

    // 3. Colocar desde el snapshot con el delta. dRow desplaza el índice en noteRows.
    const newSel = new Set();
    let maxEnd = 0;
    for (const s of _moveSnapshot) {
        const row     = state.noteRows.indexOf(s.note);
        const newNote = state.noteRows[row + dRow];   // delta ya clampado a índices válidos
        const newStep = s.step + dStep;
        const key     = `${newNote},${newStep}`;
        state.gridData.cells[key] = { duration: s.duration, velocity: s.velocity };
        newSel.add(key);
        maxEnd = Math.max(maxEnd, newStep + s.duration);
    }

    // 4. Ampliar el grid por la derecha si la selección rebasa el final.
    if (maxEnd > state.totalSteps) state.totalSteps = maxEnd;

    _selCells  = newSel;
    _selActive = true;
}

/** Previsualiza el movimiento en vivo mientras se arrastra (sin tocar history). */
function _previewMove(dStep, dRow) {
    const cl = _clampMoveDelta(dStep + _moveSession.dStep, dRow + _moveSession.dRow);
    _moveDelta = { dStep, dRow };   // guardamos el bruto para comparar en el próximo move
    _applyMoveFromSnapshot(cl.dStep, cl.dRow);
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawTimelineRuler();
}

/** Finaliza el arrastre de la selección: confirma posición, refresca análisis. */
function _finishMove() {
    _movingSel = false;
    canvas.style.cursor = '';   // el siguiente movimiento del ratón decide el cursor
    const moved = _moveDelta && (_moveDelta.dStep !== 0 || _moveDelta.dRow !== 0);
    if (moved) {
        // Registrar UN punto de historia con el estado PREVIO a este arrastre,
        // luego confirmar el delta total (sesión + arrastre) ya clampado.
        const cl = _clampMoveDelta(_moveDelta.dStep + _moveSession.dStep, _moveDelta.dRow + _moveSession.dRow);
        state.gridData.cells = _cloneCells(_moveHistBak.cells);
        state.totalSteps     = _moveHistBak.totalSteps;
        historyPush();
        _applyMoveFromSnapshot(cl.dStep, cl.dRow);
        _endMoveSession(cl.dStep, cl.dRow);
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
        drawTimelineRuler();
        scheduleHarmonicAnalysis();
        tabMarkDirty();
    } else {
        // Sin desplazamiento: la nota pudo quedar seleccionada al empezar → mostrarlo
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    }
    _moveStart    = null;
    _moveSnapshot = null;
    _moveDelta    = null;
    _moveGridBak  = null;
    _moveHistBak  = null;
    _updateFragmentButtons();
}

// ---- Redimensionado de notas por sus bordes ----

/**
 * ¿Está el ratón sobre el borde de inicio o de fin de alguna nota de su fila?
 * Zona sensible: min(6px, ancho/3), para que la parte central de la nota siga
 * siendo clicable incluso con el zoom mínimo. Si dos notas se tocan (fin de una =
 * inicio de otra) gana la nota que queda bajo el ratón.
 * Devuelve { note, step, edge: 'start'|'end' } o null.
 */
function _edgeHit(e) {
    if (!state.gridData) return null;
    const { x, y } = _mouseXY(e);
    const rowIndex = Math.floor(y / state.rowHeight);
    if (rowIndex < 0 || rowIndex >= state.noteRows.length) return null;
    const note   = state.noteRows[rowIndex];
    const prefix = `${note},`;
    const sw     = state.stepWidth;

    let best = null;
    for (const [key, cell] of Object.entries(state.gridData.cells)) {
        if (!key.startsWith(prefix)) continue;
        const step = parseInt(key.slice(prefix.length));
        const x0   = step * sw;
        const x1   = (step + cell.duration) * sw;
        const hit  = Math.min(6, (x1 - x0) / 3);
        const inside = x >= x0 && x < x1;
        let edge = null, dist = Infinity;
        if (Math.abs(x - x0) <= hit)      { edge = 'start'; dist = Math.abs(x - x0); }
        else if (Math.abs(x - x1) <= hit) { edge = 'end';   dist = Math.abs(x - x1); }
        if (!edge) continue;
        // Preferir la nota que contiene al ratón; si no, la del borde más cercano
        if (!best || (inside && !best.inside) || (inside === best.inside && dist < best.dist)) {
            best = { note, step, edge, inside, dist };
        }
    }
    return best ? { note: best.note, step: best.step, edge: best.edge } : null;
}

/**
 * Datos de una nota para redimensionarla: posición original y límites que le
 * ponen sus notas vecinas de la misma fila (el borde se detiene al llegar a ellas).
 */
function _resizeMember(note, step) {
    const cell    = state.gridData.cells[`${note},${step}`];
    const origEnd = step + cell.duration;
    const prefix  = `${note},`;
    let minStart = 0, maxEnd = Infinity;
    for (const [key, c] of Object.entries(state.gridData.cells)) {
        if (!key.startsWith(prefix)) continue;
        const s = parseInt(key.slice(prefix.length));
        if (s === step) continue;
        if (s < step)         minStart = Math.max(minStart, Math.min(step, s + c.duration));
        else if (s >= origEnd) maxEnd  = Math.min(maxEnd, s);
    }
    return { note, origStep: step, origEnd, velocity: cell.velocity, minStart, maxEnd };
}

/**
 * Inicia el redimensionado. Si la nota agarrada forma parte de una selección de
 * varias notas, se redimensionan TODAS en los mismos cuadros (mismo delta).
 */
function _startResize({ note, step, edge }) {
    const grabbedKey = `${note},${step}`;
    const keys = (_selCells.size > 1 && _selCells.has(grabbedKey)) ? [..._selCells] : [grabbedKey];
    const members = keys
        .filter(k => state.gridData.cells[k])
        .map(k => { const [n, s] = k.split(',').map(Number); return _resizeMember(n, s); });
    const g = members.find(m => m.note === note && m.origStep === step);

    // Rango de delta permitido para que ninguna nota del grupo baje de 1 cuadro
    // ni pase de su vecina (fin: mover el fin; inicio: mover el inicio)
    let dMin = -Infinity, dMax = Infinity;
    for (const m of members) {
        if (edge === 'end') {
            dMin = Math.max(dMin, (m.origStep + 1) - m.origEnd);
            dMax = Math.min(dMax, m.maxEnd - m.origEnd);
        } else {
            dMin = Math.max(dMin, m.minStart - m.origStep);
            dMax = Math.min(dMax, (m.origEnd - 1) - m.origStep);
        }
    }

    const gridBak = {};
    for (const [k, v] of Object.entries(state.gridData.cells)) gridBak[k] = { ...v };

    _resizing = {
        edge, members, group: members.length > 1, dMin, dMax, delta: 0,
        // Nota agarrada (etiqueta y referencia del ratón)
        note, origStep: g.origStep, origEnd: g.origEnd, curStart: g.origStep, curEnd: g.origEnd,
        gridBak, totalBak: state.totalSteps, selBak: new Set(_selCells),
    };
    canvas.style.cursor = 'ew-resize';
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);   // etiqueta con el nº de cuadrados
}

/**
 * Coloca las notas del redimensionado con el delta dado, partiendo del backup
 * (sin history). Recibe el estado por parámetro: _finishResize ya ha puesto
 * _resizing a null cuando la llama. Actualiza la selección (las claves cambian
 * al mover el inicio).
 */
function _applyResize(r, delta) {
    state.gridData.cells = {};
    for (const [k, v] of Object.entries(r.gridBak)) state.gridData.cells[k] = { ...v };
    state.totalSteps = r.totalBak;
    const sel = new Set(r.selBak);
    for (const m of r.members) delete state.gridData.cells[`${m.note},${m.origStep}`];
    for (const m of r.members) {
        const start = r.edge === 'start' ? m.origStep + delta : m.origStep;
        const end   = r.edge === 'end'   ? m.origEnd  + delta : m.origEnd;
        state.gridData.cells[`${m.note},${start}`] = { duration: end - start, velocity: m.velocity };
        if (sel.delete(`${m.note},${m.origStep}`)) sel.add(`${m.note},${start}`);
        // Ampliar el grid por la derecha si la nota rebasa el final
        if (end > state.totalSteps) state.totalSteps = end;
    }
    _selCells = sel;
}

/** Arrastre en curso: el borde se ajusta a la línea de paso más cercana al ratón. */
function _updateResize(e) {
    const r = _resizing;
    const boundary = Math.round(_mouseXY(e).x / state.stepWidth);
    const raw   = boundary - (r.edge === 'end' ? r.origEnd : r.origStep);
    const delta = Math.max(r.dMin, Math.min(r.dMax, raw));
    if (delta === r.delta) return;
    r.delta    = delta;
    r.curStart = r.edge === 'start' ? r.origStep + delta : r.origStep;
    r.curEnd   = r.edge === 'end'   ? r.origEnd  + delta : r.origEnd;
    _applyResize(r, delta);
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawTimelineRuler();
}

/**
 * Fin del arrastre: un único punto de historia con el estado previo.
 * (Un clic sobre el borde no crea ni borra notas: el clic se gestiona en
 * mouseup solo cuando no hubo redimensionado.)
 */
function _finishResize() {
    const r = _resizing;
    _resizing = null;
    canvas.style.cursor = '';
    if (r.delta === 0) {
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);   // quitar la etiqueta
        return;
    }

    state.gridData.cells = {};
    for (const [k, v] of Object.entries(r.gridBak)) state.gridData.cells[k] = { ...v };
    state.totalSteps = r.totalBak;
    historyPush();
    _applyResize(r, r.delta);

    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawTimelineRuler();
    scheduleHarmonicAnalysis();
    tabMarkDirty();
    _updateFragmentButtons();
}

// Seguir el arrastre del borde / de la nota en dibujo aunque el ratón salga del canvas
function _onDocumentMouseMove(e) {
    if (_resizing) _updateResize(e);
    else if (_drawing) _updateDraw(e);
}

function _onMouseMove(e) {
    if (_resizing || _drawing) return;   // los gestiona _onDocumentMouseMove
    // Pulsado pero aún sin decidir: al pasar el umbral empieza el arrastre que toque
    if (_press) {
        if (Math.hypot(e.clientX - _press.x, e.clientY - _press.y) < _DRAG_PX) return;
        _beginDrag(e);
        if (_drawing) return;
    }
    if (_movingSel) {
        const c = _coordsFromEvent(e);
        const dStep = c.step     - _moveStart.step;
        const dRow  = c.rowIndex - _moveStart.rowIndex;
        if (dStep !== _moveDelta.dStep || dRow !== _moveDelta.dRow) {
            _previewMove(dStep, dRow);
        }
        return;
    }
    if (_selDragging) {
        _selDragEnd = _coordsFromEvent(e);
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
        return;
    }
    // Sin arrastre: flecha ↔ al pasar sobre el borde de una nota
    // Sin arrastre: ↔ en el borde de una nota · ✥ (mover) sobre una nota seleccionada
    const mods = e.ctrlKey || e.shiftKey || e.altKey;
    canvas.style.cursor = (!mods && _edgeHit(e)) ? 'ew-resize'
                        : (!mods && _overSelectedNote(e)) ? 'move' : '';
}

/** ¿El ratón está sobre una nota que forma parte de la selección? */
function _overSelectedNote(e) {
    if (_selCells.size === 0) return false;
    const cell = _cellFromEvent(e);
    if (!cell) return false;
    const key = _noteKeyAt(cell.step, cell.note);
    return !!key && _selCells.has(key);
}

/**
 * Fin de cualquier gesto (el mouseup del canvas también llega aquí por burbuja,
 * así que se gestiona todo en un único sitio, dentro o fuera del canvas).
 */
function _onDocumentMouseUp(e) {
    if (e.button !== 0) return;
    if (_resizing) { _finishResize(); return; }
    if (_drawing)  { _finishDraw();   return; }
    if (_movingSel) { _finishMove();  return; }
    if (_selDragging) {
        _selDragging = false;
        _selDragEnd  = _coordsFromEvent(e);
        _selectionFromRect();
        _selActive = _selCells.size > 0;
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
        _updateFragmentButtons();   // habilitar Copiar/Eliminar con la selección
        return;
    }
    // Pulsado y soltado sin pasar el umbral de arrastre → clic
    if (_press) {
        const p = _press;
        _press = null;
        _click(p);
    }
}

// ---- Operaciones de fragmento A-B ----

export function copyFragment() {
    // Si hay selección rectangular activa, el botón copia la selección.
    if (_selCells.size > 0) { selectionCopy(); return; }
    if (state.loopA < 0 || state.loopB <= state.loopA) return;   // región del bucle (activo o no)
    const cells = [];
    for (const [key, cell] of Object.entries(state.gridData.cells)) {
        const [noteStr, stepStr] = key.split(',');
        const step = parseInt(stepStr);
        if (step < state.loopA || step >= state.loopB) continue;
        cells.push({ relStep: step - state.loopA, note: parseInt(noteStr), duration: cell.duration, velocity: cell.velocity });
    }
    state._clipboardFragment = { length: state.loopB - state.loopA, cells };
    _updateFragmentButtons();
}

/**
 * Pega el fragmento del portapapeles en la posición del playhead. Las notas
 * pegadas quedan SELECCIONADAS (como una selección rectangular), listas para
 * reposicionarlas arrastrándolas o con las flechas — sin botones de octava.
 */
export function pasteFragment() {
    if (!state._clipboardFragment) return;
    historyPush();
    const atStep = Math.max(0, state.pasoActual);

    const newSel = new Set();
    for (const c of state._clipboardFragment.cells) {
        const targetNote = Math.max(0, Math.min(127, c.note));
        const targetStep = atStep + c.relStep;
        if (targetStep + c.duration > state.totalSteps) state.totalSteps = targetStep + c.duration;
        const key = `${targetNote},${targetStep}`;
        state.gridData.cells[key] = { duration: c.duration, velocity: c.velocity };
        newSel.add(key);
    }

    // Dejar las notas pegadas seleccionadas para poder moverlas de inmediato.
    _selCells  = newSel;
    _selActive = newSel.size > 0;

    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawTimelineRuler();
    scheduleHarmonicAnalysis();
    tabMarkDirty();
    _updateFragmentButtons();
}

/**
 * Mueve la selección activa con el teclado: ±pasos / ±filas (semitonos en
 * noteRows). Clampa a bordes y amplía el grid a la derecha. Devuelve true si
 * había selección y se movió (para que el llamador haga preventDefault).
 */
export function moveSelection(dStep, dRow) {
    if (_selCells.size === 0) return false;
    _beginMoveSession();

    const s0 = _moveSession;
    const cl = _clampMoveDelta(dStep + s0.dStep, dRow + s0.dRow);
    if (cl.dStep === s0.dStep && cl.dRow === s0.dRow) { _moveSnapshot = _moveGridBak = null; return true; }

    historyPush();
    _applyMoveFromSnapshot(cl.dStep, cl.dRow);
    _endMoveSession(cl.dStep, cl.dRow);
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawTimelineRuler();
    scheduleHarmonicAnalysis();
    tabMarkDirty();

    _moveSnapshot = _moveGridBak = null;
    return true;
}

export function deleteFragment() {
    // Si hay selección rectangular activa, el botón borra la selección.
    if (_selCells.size > 0) { selectionDelete(); return; }
    if (state.loopA < 0 || state.loopB <= state.loopA) return;   // región del bucle (activo o no)
    historyPush();
    const fragLen = state.loopB - state.loopA;
    const newCells = {};
    for (const [key, cell] of Object.entries(state.gridData.cells)) {
        const [noteStr, stepStr] = key.split(',');
        const step = parseInt(stepStr);
        if (step >= state.loopA && step < state.loopB) continue;
        const newStep = step >= state.loopB ? step - fragLen : step;
        newCells[`${noteStr},${newStep}`] = { ...cell };
    }
    state.gridData.cells = newCells;
    state.totalSteps = Math.max(0, state.totalSteps - fragLen);
    state.loopA = state.loopB = -1;
    state.loopAB = false;
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawTimelineRuler();
    _updateAbBtn();
    scheduleHarmonicAnalysis();
}

// ---- Selección rectangular ----

function _selectionFromRect() {
    if (!_selDragStart || !_selDragEnd) return;
    const r1 = Math.min(_selDragStart.rowIndex, _selDragEnd.rowIndex);
    const r2 = Math.max(_selDragStart.rowIndex, _selDragEnd.rowIndex);
    const s1 = Math.min(_selDragStart.step,     _selDragEnd.step);
    const s2 = Math.max(_selDragStart.step,     _selDragEnd.step);
    // Con Mayús se parte de la selección que había (se añade); sin Mayús, de cero
    _selCells = new Set(_selBase);
    _selBase  = new Set();
    for (const [key, cell] of Object.entries(state.gridData.cells)) {
        const [noteStr, stepStr] = key.split(',');
        const step     = parseInt(stepStr);
        const rowIndex = state.noteRows.indexOf(parseInt(noteStr));
        if (rowIndex < r1 || rowIndex > r2) continue;
        if (step > s2 || step + cell.duration - 1 < s1) continue;
        _selCells.add(key);
    }
}

export function selectionDelete() {
    if (!_selCells.size) return;
    historyPush();
    for (const key of _selCells) delete state.gridData.cells[key];
    selectionClear();
    scheduleHarmonicAnalysis();
    tabMarkDirty();
}

export function selectionCopy() {
    if (!_selCells.size) return;
    let minStep = Infinity;
    for (const key of _selCells) {
        const step = parseInt(key.split(',')[1]);
        if (step < minStep) minStep = step;
    }
    const cells = [];
    let maxEnd = 0;
    for (const key of _selCells) {
        const [noteStr, stepStr] = key.split(',');
        const step = parseInt(stepStr);
        const cell = state.gridData.cells[key];
        cells.push({ relStep: step - minStep, note: parseInt(noteStr), duration: cell.duration, velocity: cell.velocity });
        maxEnd = Math.max(maxEnd, step - minStep + cell.duration);
    }
    state._clipboardFragment = { length: maxEnd, cells };
    _updateFragmentButtons();
}

export function selectionClear() {
    _selActive    = false;
    _selCells     = new Set();
    _selDragStart = null;
    _selDragEnd   = null;
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    _updateFragmentButtons();   // re-deshabilitar Copiar/Eliminar si ya no hay selección ni rango
}

export function _updateFragmentButtons() {
    const hasRange = state.loopA >= 0 && state.loopB > state.loopA;   // región del bucle
    const hasSel   = _selCells.size > 0;
    const hasFrag  = !!state._clipboardFragment;
    // Copiar/Eliminar operan sobre la selección rectangular O el rango A→B.
    const canCopyDelete = hasRange || hasSel;
    const copyBtn      = document.getElementById('copyFragBtn');
    const pasteBtn     = document.getElementById('pasteFragBtn');
    const deleteBtn    = document.getElementById('deleteFragBtn');
    if (copyBtn)     copyBtn.disabled    = !canCopyDelete;
    if (deleteBtn)   deleteBtn.disabled  = !canCopyDelete;
    if (pasteBtn)    pasteBtn.disabled   = !hasFrag;
}

/** Devuelve el estado de selección actual (para serializar en tabs). */
export function getSelectionState() {
    return {
        selCells:  [..._selCells],
        selActive: _selActive,
    };
}

/**
 * Referencias vivas del estado de selección, para que piano-roll.js
 * dibuje el overlay sin guards `typeof _selCells`. Devuelve el propio
 * Set/objetos (no copias) — solo para lectura durante el render.
 */
export function getSelCells()   { return _selCells; }

/**
 * Nota que se está estirando/encogiendo (borde) o creando (modo dibujo), o null.
 * piano-roll.js lo usa para pintar la etiqueta con el nº de cuadrados y, al
 * crear, la previsualización de la nota (`preview: true`).
 * @returns {{ note, start, end, edge: 'start'|'end', preview?: boolean } | null}
 */
export function getResizeInfo() {
    if (_drawing) {
        const start = Math.min(_drawing.startStep, _drawing.curStep);
        const end   = Math.max(_drawing.startStep, _drawing.curStep) + 1;
        return { note: _drawing.note, start, end,
                 edge: _drawing.curStep >= _drawing.startStep ? 'end' : 'start', preview: true };
    }
    if (!_resizing) return null;
    const r = _resizing;
    // En grupo, la etiqueta muestra el cambio relativo (+2, −1…) que se aplica a todas
    const label = r.group ? (r.delta > 0 ? `+${r.delta}` : r.delta < 0 ? `−${-r.delta}` : '±0') : undefined;
    return { note: r.note, start: r.curStart, end: r.curEnd, edge: r.edge, label };
}
export function getSelDrag()    { return { dragging: _selDragging, start: _selDragStart, end: _selDragEnd }; }

/** Restaura el estado de selección (al restaurar un tab). */
export function setSelectionState(selCells, selActive) {
    _selCells     = new Set(selCells || []);
    _selActive    = selActive || false;
    _selDragging  = false;
    _selDragStart = null;
    _selDragEnd   = null;
}

// ---- Registro de eventos (llamado desde main.js) ----

export function initCanvasEvents() {
    canvas.addEventListener('mousedown', _onMouseDown);
    canvas.addEventListener('mousemove', _onMouseMove);
    // El fin de cualquier gesto (clic incluido) se gestiona en el documento:
    // así también funciona si se suelta el botón fuera del canvas.
    document.addEventListener('mouseup', _onDocumentMouseUp);
    document.addEventListener('mousemove', _onDocumentMouseMove);
}
