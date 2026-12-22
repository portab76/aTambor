// ============================================================
// tabs.js — Sistema de pestañas multi-documento
// Cada tab guarda una copia completa del estado del grid.
// El portapapeles (_clipboardFragment) es COMPARTIDO entre tabs.
// ============================================================

import { state } from './state.js';
import { getUndoRedoStacks, setUndoRedoStacks } from './history.js';
import { getSelectionState, setSelectionState } from './editor.js';
import { play, stop } from './playback.js';
import { applyZoom, drawPianoRollWithPlayhead, toggleNewGridPanel, closeNewGridPanel, _enableMeasureButtons } from './piano-roll.js';
import { drawTimelineRuler, _updateAbBtn } from './timeline-ruler.js';
import { drawChordRow } from './chord-row.js';
import { _tpSlider } from './transpose.js';
import { playBtn, stopBtn, debugDiv } from './dom-refs.js';

// ── Estado por defecto de un tab vacío ───────────────────────
function _tabDefaults() {
    return {
        name:    'Sin título',
        isDirty: false,

        gridData:     { cells: {} },
        noteRows:     [],
        totalSteps:   0,
        ticksPerStep: 0,
        stepWidth:    8,
        rowHeight:    25,

        rawEvents:  [],
        tempoMap:   [{ tick: 0, bpm: 120 }],
        ppqn:       96,
        totalTicks: 0,
        midiData:   null,

        selectedChannel:     null,
        instrumentNames:     [],
        currentMidiFileName: '',
        // Origen en la biblioteca MIDI: [{ fileId, fileName, channel }].
        // rawEvents solo contiene los eventos de esos canales, no el archivo entero.
        source: [],
        compact: false,   // abierto "sin silencios" desde la biblioteca (pistas marcadas)
        // Texto del panel "ℹ Info" de esta pestaña (origen, PPQN, análisis…)
        infoHtml: '<strong>Info MIDI:</strong> ningún archivo cargado.',

        currentTimeSig: { numerator: 4, denominator: 4, stepsPerMeasure: 16, stepsPerBeat: 4 },

        loopA: -1, loopB: -1, loopAB: false,
        pasoActual: 0,

        currentHarmonicSegments: [],
        currentFusedSegments:    [],
        currentPhraseSegments:   [],
        breathingSegments:       [],
        currentKey:         'C',
        fusionStepsPerUnit: 4,

        transposeOffset: 0,

        scrollLeft: 0,
        scrollTop:  0,
        bpm:        120,
        viewLevel:  'pasos',

        undoStack: [],
        redoStack: [],

        selCells:  [],
        selActive: false,

        tempoPoints:    [{ step: 0, bpm: 120 }],
        sectionMarkers: [],
    };
}

let _tabs          = [_tabDefaults()];
let _activeTabIdx  = 0;

// ── Captura del estado global en el slot activo ───────────────
function _tabSaveCurrent() {
    const t = _tabs[_activeTabIdx];
    if (!t) return;

    t.gridData    = JSON.parse(JSON.stringify(state.gridData));
    t.noteRows    = [...state.noteRows];
    t.totalSteps  = state.totalSteps;
    t.ticksPerStep = state.ticksPerStep;
    t.stepWidth   = state.stepWidth;
    t.rowHeight   = state.rowHeight;

    t.rawEvents  = state.rawEvents.map(e => ({ ...e }));
    t.tempoMap   = state.tempoMap.map(e => ({ ...e }));
    t.ppqn       = state.ppqn;
    t.totalTicks = state.totalTicks;
    t.midiData   = state.midiData ? JSON.parse(JSON.stringify(state.midiData)) : null;

    t.selectedChannel     = state.selectedChannel;
    t.instrumentNames     = [...state.instrumentNames];
    t.currentMidiFileName = state.currentMidiFileName;

    t.currentTimeSig = { ...state.currentTimeSig };

    t.loopA  = state.loopA;
    t.loopB  = state.loopB;
    t.loopAB = state.loopAB;
    t.pasoActual = state.pasoActual;

    t.currentHarmonicSegments = JSON.parse(JSON.stringify(state.currentHarmonicSegments));
    t.currentFusedSegments    = JSON.parse(JSON.stringify(state.currentFusedSegments));
    t.currentPhraseSegments   = JSON.parse(JSON.stringify(state.currentPhraseSegments));
    t.breathingSegments       = JSON.parse(JSON.stringify(state.breathingSegments));
    t.currentKey          = state.currentKey;
    t.fusionStepsPerUnit  = state.fusionStepsPerUnit;

    const gs = document.getElementById('gridScroll');
    if (gs) { t.scrollLeft = gs.scrollLeft; t.scrollTop = gs.scrollTop; }

    const { undoStack, redoStack } = getUndoRedoStacks();
    t.undoStack = undoStack;
    t.redoStack = redoStack;
    const { selCells, selActive } = getSelectionState();
    t.selCells  = selCells;
    t.selActive = selActive;
    t.tempoPoints    = state.tempoPoints.map(tp => ({ ...tp }));
    t.sectionMarkers = state.sectionMarkers.map(sm => ({ ...sm }));

    const bpmEl = document.getElementById('bpmInput');
    if (bpmEl) t.bpm = parseFloat(bpmEl.value) || 120;

    const sel = document.getElementById('viewLevelSelect');
    if (sel) t.viewLevel = sel.value;

    if (debugDiv) t.infoHtml = debugDiv.innerHTML;
}

// ── Restauración del estado desde un slot ────────────────────
function _tabRestoreFrom(t) {
    // Parar reproducción
    if (state.reproduciendo) stop();

    state.gridData     = JSON.parse(JSON.stringify(t.gridData));
    state.noteRows     = [...t.noteRows];
    state.totalSteps   = t.totalSteps;
    state.ticksPerStep = t.ticksPerStep;
    state.stepWidth    = t.stepWidth;
    state.rowHeight    = t.rowHeight;

    state.rawEvents  = t.rawEvents.map(e => ({ ...e }));
    state.tempoMap   = t.tempoMap.map(e => ({ ...e }));
    state.ppqn       = t.ppqn;
    state.totalTicks = t.totalTicks;
    state.midiData   = t.midiData ? JSON.parse(JSON.stringify(t.midiData)) : null;

    state.selectedChannel     = t.selectedChannel;
    state.instrumentNames     = [...t.instrumentNames];
    state.currentMidiFileName = t.currentMidiFileName;

    state.currentTimeSig = { ...t.currentTimeSig };

    state.loopA  = t.loopA;
    state.loopB  = t.loopB;
    state.loopAB = t.loopAB;
    state.pasoActual    = 0;
    state.reproduciendo = false;

    state.currentHarmonicSegments = JSON.parse(JSON.stringify(t.currentHarmonicSegments));
    state.currentFusedSegments    = JSON.parse(JSON.stringify(t.currentFusedSegments));
    state.currentPhraseSegments   = JSON.parse(JSON.stringify(t.currentPhraseSegments));
    state.breathingSegments       = JSON.parse(JSON.stringify(t.breathingSegments));
    state.currentKey         = t.currentKey;
    state.fusionStepsPerUnit = t.fusionStepsPerUnit;

    const hasGrid = Object.keys(state.gridData.cells).length > 0;

    // ── BPM ──
    const bpmEl = document.getElementById('bpmInput');
    if (bpmEl) bpmEl.value = t.bpm;

    // ── Selector de vista armónica ──
    const viewSel = document.getElementById('viewLevelSelect');
    if (viewSel) {
        const level = (t.currentHarmonicSegments.length > 0) ? t.viewLevel : 'pasos';
        viewSel.value    = level;
        viewSel.disabled = !hasGrid;
        const respOpt   = viewSel.querySelector('option[value="respiración"]');
        if (respOpt)   respOpt.disabled   = (t.breathingSegments.length === 0);
        const frasesOpt = viewSel.querySelector('option[value="frases"]');
        if (frasesOpt) frasesOpt.disabled = (t.currentPhraseSegments.length === 0);
    }

    // ── Transport ──
    playBtn.disabled = !hasGrid;
    stopBtn.disabled = false;

    // ── Botones de toolbar ──
    const abBtn         = document.getElementById('abLoopBtn');
    const chordPanelBtn = document.getElementById('chordPanelBtn');
    const activeNotesBtn= document.getElementById('activeNotesBtn');
    if (abBtn)          abBtn.disabled          = !hasGrid;
    if (chordPanelBtn)  chordPanelBtn.disabled  = !hasGrid;
    if (activeNotesBtn) activeNotesBtn.disabled = !hasGrid;

    // ── Botones de compases ──
    if (hasGrid) _enableMeasureButtons();

    // ── Panel "ℹ Info": el de esta pestaña ──
    if (debugDiv) debugDiv.innerHTML = t.infoHtml || '<strong>Info MIDI:</strong> ningún archivo cargado.';

    // ── Etiqueta de compás de la regla ──
    const rulerLabel = document.getElementById('rulerTimeSigLabel');
    if (rulerLabel) rulerLabel.textContent = `${t.currentTimeSig.numerator} / ${t.currentTimeSig.denominator}`;

    // ── Piano roll ──
    if (hasGrid) {
        applyZoom(t.stepWidth, t.rowHeight);
    } else {
        drawPianoRollWithPlayhead(-1);
        drawTimelineRuler();
    }

    // ── Chord row ──
    const chordRow = document.getElementById('chordRowContainer');
    if (chordRow) {
        if (t.currentHarmonicSegments.length) {
            const keyObj = _tabParseKey(t.currentKey);
            const segs   = _tabActiveSegs(t);
            drawChordRow(segs, keyObj);
        } else {
            chordRow.innerHTML = '';
        }
    }

    // ── Transposición: global, no por tab — refrescar UI con el valor actual ──
    _tpSlider(state.transposeOffset);

    // ── A-B ──
    _updateAbBtn();

    // ── Heat map ── (se recalcula bajo demanda desde la interpretación)
    state.heatMapData = null;

    // ── Historial Undo/Redo ──
    setUndoRedoStacks(t.undoStack, t.redoStack);
    setSelectionState(t.selCells, t.selActive);
    state.tempoPoints    = (t.tempoPoints    || [{ step: 0, bpm: 120 }]).map(tp => ({ ...tp }));
    state.sectionMarkers = (t.sectionMarkers || []).map(sm => ({ ...sm }));

    // ── Scroll ──
    const gs = document.getElementById('gridScroll');
    if (gs) { gs.scrollLeft = t.scrollLeft; gs.scrollTop = t.scrollTop; }
}

// ── Helpers internos ─────────────────────────────────────────
function _tabParseKey(keyStr) {
    if (!keyStr) return null;
    const isMinor = keyStr.endsWith('m');
    return { tonic: keyStr.replace('m', ''), mode: isMinor ? 'minor' : 'major', rootClass: 0 };
}

function _tabActiveSegs(t) {
    const level = t.viewLevel;
    if (level === 'respiración' && t.breathingSegments.length)    return t.breathingSegments;
    if (level === 'frases'      && t.currentPhraseSegments.length) return t.currentPhraseSegments;
    if (level === 'acordes'     && t.currentFusedSegments.length)  return t.currentFusedSegments;
    return t.currentHarmonicSegments;
}

// ── API pública ──────────────────────────────────────────────

/** Cambia al tab idx guardando el estado actual. */
export function tabSwitch(idx) {
    if (idx === _activeTabIdx || idx < 0 || idx >= _tabs.length) return;
    // El panel "nuevo grid" pertenece al tab que se abandona: cerrarlo para que
    // su clic de compases no caiga sobre el tab al que cambiamos.
    closeNewGridPanel();
    const wasPlaying = state.reproduciendo;
    _tabSaveCurrent();
    _activeTabIdx = idx;
    _tabRestoreFrom(_tabs[_activeTabIdx]);
    _tabRender();
    // Si había reproducción activa y el nuevo tab tiene notas, arrancar automáticamente
    if (wasPlaying && Object.keys(state.gridData.cells).length > 0) {
        play();
    }
}

/** Crea un tab vacío y cambia a él. */
export function tabNew() {
    _tabSaveCurrent();
    _tabs.push(_tabDefaults());
    _activeTabIdx = _tabs.length - 1;
    _tabRestoreFrom(_tabs[_activeTabIdx]);
    _tabRender();
}

/**
 * Punto de entrada unificado para el botón [+] y "📄 Nuevo" del menú.
 * Si el tab activo tiene contenido crea uno nuevo primero; luego abre
 * el panel de configuración de compases/BPM.
 */
export function tabNewWithDialog() {
    const hasContent = Object.keys(state.gridData.cells).length > 0 || state.noteRows.length > 0;
    if (hasContent) {
        _tabSaveCurrent();
        _tabs.push(_tabDefaults());
        _activeTabIdx = _tabs.length - 1;
        _tabRestoreFrom(_tabs[_activeTabIdx]);
        _tabRender();
    }
    toggleNewGridPanel();
}

/** Cierra el tab idx. Siempre queda al menos 1. */
export function tabClose(idx) {
    if (_tabs.length === 1) return;
    const t = _tabs[idx];
    const hasContent = Object.keys(t.gridData.cells).length > 0;
    if (t.isDirty && hasContent) {
        if (!confirm(`¿Cerrar "${t.name}" sin guardar?`)) return;
    }
    // Cerrar el panel "nuevo grid" si estaba abierto: tras cerrar el tab caería
    // sobre otro tab y un clic en un número de compases lo sobrescribiría.
    closeNewGridPanel();
    _tabs.splice(idx, 1);
    if (_activeTabIdx > idx)  _activeTabIdx--;
    if (_activeTabIdx >= _tabs.length) _activeTabIdx = _tabs.length - 1;
    _tabRestoreFrom(_tabs[_activeTabIdx]);
    _tabRender();
}

/** Actualiza el nombre del tab activo y quita el flag dirty. */
export function tabMarkFileLoaded(name) {
    const t = _tabs[_activeTabIdx];
    t.name    = name || 'Sin título';
    t.isDirty = false;
    _tabRender();
}

/** Marca el tab activo como modificado (muestra ●). */
export function tabMarkDirty() {
    if (!_tabs[_activeTabIdx].isDirty) {
        _tabs[_activeTabIdx].isDirty = true;
        _tabRender();
    }
}

// ── Render del tab bar ───────────────────────────────────────
function _tabRender() {
    const list = document.getElementById('tabList');
    if (!list) return;
    list.innerHTML = '';

    _tabs.forEach((t, idx) => {
        const el = document.createElement('div');
        el.className = 'tab-item' + (idx === _activeTabIdx ? ' tab-active' : '');

        const label = document.createElement('span');
        label.className   = 'tab-label';
        label.textContent = (t.isDirty ? '● ' : '') + t.name;
        label.title       = t.name + (t.source?.length
            ? '\nOrigen: ' + t.source.map(s => `${s.fileName} · canal ${s.channel + 1}`).join(', ')
            : '');
        label.onclick     = () => tabSwitch(idx);

        const closeBtn = document.createElement('span');
        closeBtn.className   = 'tab-close';
        closeBtn.textContent = '✕';
        closeBtn.title       = 'Cerrar tab';
        closeBtn.onclick     = (e) => { e.stopPropagation(); tabClose(idx); };

        el.appendChild(label);
        el.appendChild(closeBtn);
        list.appendChild(el);
    });

}

// ── Helpers para el módulo raíz (midiGrid.js) ────────────────
// Evitan que el entry point manipule _tabs / _activeTabIdx directamente.

/**
 * Crea un nuevo tab pre-cargado, lo activa y restaura su estado.
 * Devuelve el índice del nuevo tab.
 * @param {Object} preload  campos a fusionar sobre _tabDefaults()
 */
export function tabPushPreloaded(preload = {}) {
    _tabSaveCurrent();
    const t = Object.assign(_tabDefaults(), preload);
    _tabs.push(t);
    _activeTabIdx = _tabs.length - 1;
    _tabRestoreFrom(t);
    _tabRender();
    return _activeTabIdx;
}

/**
 * Índice del tab abierto con UNA sola pista de la biblioteca (fileId + canal),
 * o -1. Los tabs combinados (varias pistas) no cuentan. `compact` distingue la
 * versión sin silencios de la normal (son tabs distintos).
 */
export function tabIndexBySource(fileId, channel, compact = false) {
    return _tabs.findIndex(t => t.source?.length === 1 && !!t.compact === compact &&
        t.source[0].fileId === fileId && t.source[0].channel === channel);
}

document.addEventListener('DOMContentLoaded', () => { _tabRender(); });
