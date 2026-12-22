// ============================================================
// midiGrid.js — Módulo raíz (entry point ES6)
// Importa todos los módulos, cablea los event listeners y expone
// en window las funciones a las que apuntan los atributos onclick
// del HTML y las llamadas cruzadas `typeof X === 'function'`.
//
// Este es el ÚNICO script que carga midiGrid.html:
//   <script type="module" src="js/midiGrid.js"></script>
// ============================================================

import { state } from './state.js';

// ── Módulos de datos / análisis ──────────────────────────────
import { loadMIDIFile } from './midi-parser.js';
import { loadMMLText, openMMLImportModal, closeMMLImportModal, mmlCallbacks } from './mml-parser.js';

// ── Biblioteca MIDI (archivos cargados + panel lateral) ──────
import { libraryInit, libraryGet, libraryBuildTab } from './midi-library.js';
import { initAudioUnlock } from './audio-unlock.js';
import {
    initLibraryPanel, toggleLibraryPanel, libraryPanelAddFiles, libraryPanelAddMML,
    libraryPanelCallbacks, libraryPanelRefresh, libraryPanelNotice, libraryPreviewStop,
    libraryPanelLoadDefaults,
} from './library-panel.js';
import {
    performHarmonicAnalysis, performHarmonicAnalysisFromGrid, performHarmonicAnalysisAsync,
    getHarmonicSegments, detectKey, findChord, analyzeChordsOnSegments,
    fuseSegments, detectPhrases, getChordFunction, detectInversion,
} from './harmonic.js';
import { exportMIDI, defaultMidiExportName } from './midi-export.js';

// ── Render del piano roll ────────────────────────────────────
import {
    buildGridFromChannel, drawPianoRoll, drawPianoRollWithPlayhead,
    drawPianoRollWithHighlightAndPlayhead, drawPianoRollWithHighlight,
    drawNoteLabels, initNoteLabelsEvents, toggleNewGridPanel,
    _doLoadBlankGrid, loadBlankGrid, applyZoom, zoom, addMeasures, removeMeasures,
    _enableMeasureButtons, _OCT_RGB,
} from './piano-roll.js';

// ── Regla de compases ────────────────────────────────────────
import {
    drawTimelineRuler, toggleTempoEditMode, initRulerSeek,
    toggleLoopAB, updateRulerPlayhead, _updateAbBtn, setLoopRegion, clearLoopRegion,
} from './timeline-ruler.js';

// ── Minimap, velocidades, calor ──────────────────────────────
import { drawMinimap, initMinimap } from './minimap.js';
import { toggleVelocityLane, drawVelocityLane, initVelocityLane } from './velocity-lane.js';
import {
    calcularHeatScores, _refreshHeatMap, calcularBreathingPoints,
} from './heat.js';
import {
    applyInterpretationToGrid, refreshInterpretPreview,
    setWeight, setRange, resetWeightsAndRanges, WEIGHTS, RANGE,
    notesToCleanByRelevance, cleanByRelevance,
} from './interpretation.js';

// ── Fila de acordes / panel armónico ─────────────────────────
import {
    drawChordRow, toggleChordPanel, onChordBlockClick, _selectChordAtStep,
    _updateChordPanelFromPlayback, _activeSegments, _playSegmentLoop,
    _startNextBatch, _toggleAutoAdvance, _cpanelPlayLoop, _cpanelPrevChord,
    _cpanelNextChord, BATCH_SIZE, initChordPanelRepeat,
} from './chord-row.js';

// ── Notas activas ────────────────────────────────────────────
import { activeNotesPanelToggle, activeNotesPanelRefresh } from './active-notes-panel.js';

// ── Reproducción ─────────────────────────────────────────────
import { play, pause, stop, togglePlay, seekToStep, MS_PER_STEP, _bpmAtStep, refreshPlaybackTempo, playbackCallbacks } from './playback.js';

// ── Historial / edición ──────────────────────────────────────
import { historyPush, historyUndo, historyRedo, historyClear } from './history.js';
import {
    initCanvasEvents, copyFragment, pasteFragment, moveSelection,
    deleteFragment, selectionDelete, selectionCopy, selectionClear,
    _updateFragmentButtons, getSelectionState, scheduleHarmonicAnalysis, toggleDrawMode,
} from './editor.js';

// ── Persistencia / recientes ─────────────────────────────────
import { saveProject, loadProject, _applyProjectData, projectCallbacks, defaultProjectName } from './persistence.js';
import {
    recentFilesAdd, toggleRecentInMenu, recentFilesLoad, recentFilesClear,
} from './recent-files.js';

// ── Tabs ─────────────────────────────────────────────────────
import {
    tabSwitch, tabNew, tabNewWithDialog, tabClose, tabMarkFileLoaded, tabMarkDirty,
    tabPushPreloaded, tabIndexBySource,
} from './tabs.js';

// ── Tema ─────────────────────────────────────────────────────
import { setTheme, toggleTheme } from './theme.js';

// ── Transposición ────────────────────────────────────────────
import { toggleTransposePanel, _sliderRange, _tpSlider, _tpShift } from './transpose.js';

// ── Paneles / menú extraídos ─────────────────────────────────
import { toggleAppMenu, closeAppMenu } from './app-menu.js';
import { toggleMotorEscalaPanel } from './motor-escala-panel.js';

// ── Referencias DOM compartidas ──────────────────────────────
import {
    fileInput, debugDiv,
    playBtn, stopBtn, canvas, ctx, gridScroll, notesPanelScroll,
} from './dom-refs.js';

// ── Hardware ESP32 ───────────────────────────────────────────
import {
    initWebSocket, sendCommand, sendStop, closeWebSocket, retryWebSocket, ESP32_IP,
} from './ws-connector.js';
import { initSerial, closeSerial } from './serial-connector.js';
import {
    buildFullSequence, buildRemainingSequence, buildRangeSequence,
    buildLedMappingCmd, validateSequenceSize,
} from './esp32-sequencer.js';
import { comprimirAMotores } from './octave-compressor.js';
import {
    MOTOR_MAP, motorForNote, motorMapUI, motorMapExport, motorMapImport,
    toggleMotorMapPanel, NUM_LEDS, ledForNote, _mmReleaseAllNotes,
    _renderMotorMapPanelRows, _renderMotorMapRows, _mmListenForKey, _mmEdit,
} from './motor-map.js';

// ============================================================
// Helper: devuelve el array de segmentos según nivel seleccionado
// ============================================================
function _activeSegmentsFor(level, analysis) {
    if (level === 'respiración' && state.breathingSegments.length)
        return state.breathingSegments;
    if (level === 'frases'  && analysis?.phraseSegments?.length) return analysis.phraseSegments;
    if (level === 'acordes' && analysis?.fusedSegments?.length)  return analysis.fusedSegments;
    return analysis?.segments || state.currentHarmonicSegments;
}

// Las referencias DOM (canvas, ctx, …) se importan de dom-refs.js.

// ---- Sincronización de scroll: columna de notas sigue al grid ----
let _lastScrollTop = 0;
gridScroll.addEventListener('scroll', () => {
    notesPanelScroll.scrollTop = gridScroll.scrollTop;
    const chordRow = document.getElementById('chordRowContainer');
    if (chordRow) chordRow.scrollLeft = gridScroll.scrollLeft;
    const ruler = document.getElementById('rulerScrollArea');
    if (ruler) ruler.scrollLeft = gridScroll.scrollLeft;
    const velLane = document.getElementById('velocityLaneScroll');
    if (velLane) velLane.scrollLeft = gridScroll.scrollLeft;
    drawMinimap();

    // Virtualización: al desplazarse verticalmente cambia la banda de filas
    // visibles, así que hay que repintar el piano roll para dibujar las nuevas
    // filas. El scroll horizontal no lo necesita (las columnas ya ocupan toda
    // la altura del canvas).
    if (gridScroll.scrollTop !== _lastScrollTop) {
        _lastScrollTop = gridScroll.scrollTop;
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    }
});

// …y al revés: rueda, teclado o dedo sobre la columna de notas mueven el grid
// (que redibuja y vuelve a alinear la columna). Si ya coinciden no hace nada,
// así los dos scrolls no se reenvían el movimiento en bucle.
notesPanelScroll.addEventListener('scroll', () => {
    if (Math.abs(notesPanelScroll.scrollTop - gridScroll.scrollTop) < 1) return;
    gridScroll.scrollTop = notesPanelScroll.scrollTop;
});

// La barra de scroll horizontal del grid le quita altura visible: la columna de
// notas lleva abajo un relleno igual para que ambas lleguen al mismo final.
function _syncNotesPanelPadding() {
    const cs  = getComputedStyle(gridScroll);
    const bar = gridScroll.offsetHeight - gridScroll.clientHeight
              - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth);
    notesPanelScroll.style.paddingBottom = `${Math.max(0, bar)}px`;
}
new ResizeObserver(_syncNotesPanelPadding).observe(gridScroll);
new ResizeObserver(_syncNotesPanelPadding).observe(canvas);   // la barra aparece/desaparece con el ancho
_syncNotesPanelPadding();

// ---- Carga de archivos MIDI → biblioteca ----
// Abrir un MIDI lo añade a la biblioteca (panel lateral); no abre ningún canal.
fileInput.addEventListener('change', (event) => {
    libraryPanelAddFiles(event.target.files);
    event.target.value = '';   // permitir volver a elegir el mismo archivo
});

// ---- Drag & drop de archivos MIDI ----
let _dragEnterCount = 0;  // contador para evitar falsos dragleave en elementos hijos

document.body.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    _dragEnterCount++;
    document.getElementById('dropOverlay').style.display = 'flex';
});

document.body.addEventListener('dragleave', () => {
    _dragEnterCount--;
    if (_dragEnterCount <= 0) {
        _dragEnterCount = 0;
        document.getElementById('dropOverlay').style.display = 'none';
    }
});

document.body.addEventListener('dragover', (e) => { e.preventDefault(); });

document.body.addEventListener('drop', (e) => {
    e.preventDefault();
    _dragEnterCount = 0;
    document.getElementById('dropOverlay').style.display = 'none';

    // Los .mid soltados van a la biblioteca (el panel se despliega solo)
    const files = Array.from(e.dataTransfer.files).filter(f => /\.midi?$/i.test(f.name));
    if (files.length) libraryPanelAddFiles(files);
});

// ---- Captura del estado MIDI actual (para clonar en tabs nuevos) ----
function _captureSnapshot() {
    return {
        rawEvents:           state.rawEvents.map(e => ({ ...e })),
        tempoMap:            state.tempoMap.map(e => ({ ...e })),
        ppqn:                state.ppqn,
        totalTicks:          state.totalTicks,
        midiData:            state.midiData ? JSON.parse(JSON.stringify(state.midiData)) : null,
        instrumentNames:     [...state.instrumentNames],
        currentMidiFileName: state.currentMidiFileName,
        currentTimeSig:      { ...state.currentTimeSig },
    };
}

// ---- Habilita transporte y herramientas tras construir un grid ----
function _enableChannelButtons() {
    playBtn.disabled = false;
    const exportBtn = document.getElementById('exportMidiMenuBtn');
    if (exportBtn) exportBtn.disabled = false;
    document.getElementById('activeNotesBtn').disabled = false;
    _enableMeasureButtons();
    const abBtn = document.getElementById('abLoopBtn');
    if (abBtn) abBtn.disabled = false;
    const chordPanelBtn = document.getElementById('chordPanelBtn');
    if (chordPanelBtn) chordPanelBtn.disabled = false;
}

/**
 * Construye el grid del canal `ch` y prepara la UI dependiente: análisis
 * armónico, heat map / respiración, botones y chord row. NO crea el tab
 * (el llamador decide si reutiliza el activo o crea uno nuevo).
 * @returns {Object|null} el análisis armónico (o null si el canal no tiene notas)
 */
// Aplica un análisis armónico (de canal) al estado + UI: segmentos, tonalidad,
// selector de vista y chord row. Compartido por las rutas sync y async.
function _applyChannelAnalysis(analysis) {
    if (!analysis) return;
    state.currentHarmonicSegments = analysis.segments;
    state.currentFusedSegments    = analysis.fusedSegments;
    state.currentPhraseSegments   = analysis.phraseSegments;
    state.currentKey = analysis.key.tonic + (analysis.key.mode === 'minor' ? 'm' : '');

    const viewSel = document.getElementById('viewLevelSelect');
    if (viewSel) {
        viewSel.disabled = false;
        viewSel.value    = 'acordes';
        viewSel.querySelector('option[value="frases"]').disabled      = (state.currentPhraseSegments.length === 0);
        viewSel.querySelector('option[value="respiración"]').disabled = (state.breathingSegments.length === 0);
    }
    drawChordRow(_activeSegmentsFor('acordes', analysis), analysis.key);
}

// Indicador de "analizando…" en el chord row mientras trabaja el worker.
function _showChordRowLoading() {
    const chordRow = document.getElementById('chordRowContainer');
    if (chordRow) {
        chordRow.innerHTML =
            '<div style="padding:8px 12px;color:var(--c-text3);font-size:12px;font-style:italic;">' +
            '⏳ Analizando armonía…</div>';
    }
}

/**
 * Construye el grid del canal `ch` y prepara la UI dependiente.
 * El análisis armónico (CPU-intensivo) se ejecuta en un Web Worker para no
 * bloquear el hilo principal con archivos MIDI grandes.
 * @param {number} ch
 * @param {Object} [opts]
 * @param {boolean} [opts.async=true] usar el worker (true) o análisis síncrono (false)
 * @returns {Promise<Object|null>} resuelve con el análisis aplicado
 */
function _buildChannelGrid(ch, { async = true, keepHeatPre = false } = {}) {
    // La compresión a motores ya no ocurre aquí: la hace comprimirTabActual(),
    // que crea un tab nuevo con los rawEvents ya comprimidos y conserva el
    // heatmap pre-compresión (keepHeatPre) para la comparación antes/después.
    if (!keepHeatPre) state.heatMapDataPreCompresion = null;

    buildGridFromChannel(ch);

    historyClear();
    state.pasoActual = 0;
    drawTimelineRuler();

    const finish = (analysis) => {
        _applyChannelAnalysis(analysis);
        calcularBreathingPoints();
        _refreshHeatMap();
        _enableChannelButtons();
        return analysis;
    };

    if (!async) {
        // Ruta síncrona (análisis en el hilo principal, sin worker).
        return Promise.resolve(finish(performHarmonicAnalysis(ch)));
    }

    // Ruta asíncrona (carga de un canal/MIDI): worker + indicador de carga.
    _showChordRowLoading();
    return performHarmonicAnalysisAsync(ch)
        .then(finish)
        .catch(err => {
            console.error('[harmonic] análisis async falló, fallback síncrono:', err);
            return finish(performHarmonicAnalysis(ch));
        });
}

/**
 * Abre en una PESTAÑA NUEVA uno o varios canales de la biblioteca y construye
 * su grid. La pestaña recibe solo los eventos de esos canales (no el archivo
 * entero). Varios canales = combinación (incluso de archivos distintos).
 * @param {Array<{fileId, channel}>} sources
 * @param {string} name  nombre de la pestaña
 * @param {Object} [opts]
 * @param {boolean} [opts.compact=false] sin silencios, como suena con ▶ en la biblioteca
 * @returns {Promise<Object|null>} el análisis armónico
 */
function _openFromLibrary(sources, name, { async = true, compact = false } = {}) {
    const built = libraryBuildTab(sources, { compact });
    if (!built) return Promise.resolve(null);
    if (state.reproduciendo) stop();
    const { tempoMismatch, tempoBpm, gapsCut, leadCut, ...preload } = built;

    // Zoom inicial: el mínimo (como tras pulsar 3 veces "reducir zoom") para ver
    // la pista entera de un vistazo. En canciones muy largas drawPianoRoll lo
    // reduce aún más si no cabe en el canvas.
    tabPushPreloaded({ ...preload, name, ...LIBRARY_OPEN_ZOOM });

    // Volver al inicio del grid (el listener de scroll sincroniza chord row y regla)
    const gs = document.getElementById('gridScroll');
    if (gs) gs.scrollLeft = 0;
    if (document.getElementById('activeNotesPanel')) activeNotesPanelRefresh();

    if (tempoMismatch) {
        libraryPanelNotice(`⚠ Los archivos combinados tienen tempos distintos: se usa el más lento (${tempoBpm} BPM).`);
    }

    const ch = preload.selectedChannel;
    const ts = preload.currentTimeSig;
    // Origen: un archivo/canal por línea (en un combinado, todos los que lo forman)
    const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const lines = preload.source.map(s => {
        const c = libraryGet(s.fileId)?.summary.channels.find(x => x.channel === s.channel);
        const instr = c && c.name !== `Canal ${s.channel + 1}` ? ` · ${esc(c.name)}` : '';
        return `&nbsp;&nbsp;📄 ${esc(s.fileName)} · Canal ${s.channel + 1}${instr}${c ? ` (${c.noteCount} notas)` : ''}`;
    });
    debugDiv.innerHTML =
        (preload.source.length > 1
            ? `<strong>Combinado de ${preload.source.length} canales:</strong><br>`
            : `<strong>Abierto desde la biblioteca:</strong><br>`) +
        lines.join('<br>') + '<br>' +
        (compact ? `✂ Sin silencios (como suena con ▶): ` +
            (leadCut ? 'silencio inicial quitado y ' : '') +
            `${gapsCut} silencio${gapsCut !== 1 ? 's' : ''} de más de 2 s acortado${gapsCut !== 1 ? 's' : ''} a 0,5 s.<br>` : '') +
        (tempoMismatch ? `⚠ Tempos distintos: se usa el más lento (${tempoBpm} BPM).<br>` : '') +
        `PPQN=${preload.ppqn} | Compás: ${ts.numerator}/${ts.denominator} (${ts.stepsPerMeasure} pasos/compás) | ` +
        `Duración: ${preload.totalTicks} ticks | Eventos: ${preload.rawEvents.length}`;

    const pending = _buildChannelGrid(ch, { async });
    _scrollToNotesOnMobile();
    return pending.then((analysis) => {
        if (analysis) {
            debugDiv.innerHTML +=
                `<br><strong>Análisis armónico:</strong> Tonalidad: ${state.currentKey} | ` +
                `Segmentos: ${state.currentHarmonicSegments.length} | Frases: ${state.currentPhraseSegments.length}`;
        }
        return analysis;
    });
}

// Zoom con el que se abren las pistas de la biblioteca (px por paso / por fila)
const LIBRARY_OPEN_ZOOM = { stepWidth: 8, rowHeight: 10 };

/**
 * En móvil las 6 octavas del grid no caben en pantalla: al abrir una pista o
 * comprimir, desplaza el grid en vertical para centrar el rango de notas que
 * se usan (si no cabe entero, muestra desde la nota más aguda).
 */
function _scrollToNotesOnMobile() {
    if (!window.matchMedia('(max-width: 768px)').matches) return;
    const gs = document.getElementById('gridScroll');
    if (!gs || !state.noteRows.length) return;

    let top = Infinity, bottom = -Infinity;
    for (const key of Object.keys(state.gridData.cells)) {
        const idx = state.noteRows.indexOf(Number(key.split(',')[0]));
        if (idx < 0) continue;
        if (idx < top)    top = idx;
        if (idx > bottom) bottom = idx;
    }
    if (top === Infinity) return;

    const rh     = state.rowHeight;
    const yTop   = top * rh;
    const span   = (bottom + 1) * rh - yTop;
    const viewH  = gs.clientHeight;
    const target = span >= viewH ? yTop : yTop + span / 2 - viewH / 2;
    gs.scrollTop = Math.max(0, Math.min(gs.scrollHeight - viewH, target));
}

// ---- Panel de la biblioteca → apertura de pestañas ----
libraryPanelCallbacks.onOpen = (sources, name, { compact = false } = {}) => {
    // En pantallas estrechas (móvil) el panel tapa el grid: cerrarlo al abrir una pista
    if (window.matchMedia('(max-width: 768px)').matches) toggleLibraryPanel(false);

    // Pista suelta que ya tiene tab (normal o sin silencios, por separado) → volver a ese tab
    if (sources.length === 1) {
        const idx = tabIndexBySource(sources[0].fileId, sources[0].channel, compact);
        if (idx >= 0) { tabSwitch(idx); return; }
    }
    _openFromLibrary(sources, name, { compact });
};
libraryPanelCallbacks.onPreviewStart = () => { if (state.reproduciendo) stop(); };
libraryPanelCallbacks.onLayoutChange = () => { drawMinimap(); };

/**
 * 🤖 Comprime la partitura del tab ACTIVO a las teclas físicas del Motor Map
 * y abre el resultado en un TAB NUEVO (el original queda intacto).
 *
 * Trabaja sobre el grid actual (state.gridData), no sobre los rawEvents del
 * MIDI original: así la compresión incluye las ediciones manuales y también
 * funciona en grids creados a mano. El heatmap pre-compresión guía las
 * colisiones y se conserva para la comparación antes/después.
 */
function comprimirTabActual() {
    if (!state.gridData || Object.keys(state.gridData.cells).length === 0) {
        console.warn('[comprimir] El tab activo no tiene notas');
        return null;
    }
    if (MOTOR_MAP.length === 0) {
        console.warn('[comprimir] No hay motores en el Motor Map');
        return null;
    }

    const ch  = state.selectedChannel ?? 0;
    const tps = (state.ppqn || 96) / 4;   // ticks por semicorchea

    // Heatmap del grid ACTUAL (pre-compresión)
    const heatPre = calcularHeatScores(state.gridData.cells, state.noteRows);

    // rawEvents sintéticos desde el grid actual (incluye ediciones manuales)
    const evts = [];
    for (const [key, cell] of Object.entries(state.gridData.cells)) {
        const [note, step] = key.split(',').map(Number);
        evts.push({ type: 'noteOn',  tick: step * tps,                   note, velocity: cell.velocity, channel: ch });
        evts.push({ type: 'noteOff', tick: (step + cell.duration) * tps, note, velocity: 0,             channel: ch });
    }
    // Orden temporal; a tick igual, los noteOff van antes (liberan la tecla)
    evts.sort((a, b) => a.tick - b.tick ||
        (a.type === b.type ? 0 : (a.type === 'noteOff' ? -1 : 1)));

    const comprimidos = comprimirAMotores(evts, ch, MOTOR_MAP, heatPre);

    // Tab nuevo con la partitura comprimida
    const snap     = _captureSnapshot();
    const baseName = (state.currentMidiFileName || 'composicion').replace(/\.midi?$/i, '');
    tabPushPreloaded({
        ...snap,
        rawEvents:           comprimidos,
        totalTicks:          Math.max(snap.totalTicks || 0, ...evts.map(e => e.tick)),
        midiData:            null,   // ya no representa el archivo original
        currentMidiFileName: baseName.endsWith('_motores') ? baseName : baseName + '_motores',
        selectedChannel:     ch,
        name: '🤖 ' + (baseName.length > 12 ? baseName.slice(0, 12) + '…' : baseName),
        ...LIBRARY_OPEN_ZOOM,   // mismo zoom que al abrir una pista de la biblioteca
    });

    // Conservar el heat pre-compresión para la comparación antes/después
    state.heatMapDataPreCompresion = heatPre;
    const pending = _buildChannelGrid(ch, { keepHeatPre: true });
    _scrollToNotesOnMobile();
    return pending;
}

// ---- Select nivel de vista armónica ----
document.getElementById('viewLevelSelect').addEventListener('change', function () {
    if (this.value === 'respiración') {
        if (state.breathingSegments.length) drawChordRow(state.breathingSegments, null);
        return;
    }
    if (!state.currentHarmonicSegments.length) return;
    const key = { tonic: state.currentKey.replace('m', ''), mode: state.currentKey.endsWith('m') ? 'minor' : 'major', rootClass: 0 };
    drawChordRow(_activeSegmentsFor(this.value, {
        segments: state.currentHarmonicSegments,
        fusedSegments: state.currentFusedSegments,
        phraseSegments: state.currentPhraseSegments
    }), key);
});

// ---- Botón notas activas ----
document.getElementById('activeNotesBtn').addEventListener('click', function () {
    activeNotesPanelToggle();
    this.classList.toggle('active', !!document.getElementById('activeNotesPanel'));
});

// ---- Botones de reproducción ----
playBtn.onclick  = play;
stopBtn.onclick  = stop;

// ---- Callbacks de UI de playback.js (desacople DOM) ----
// playback.js no toca el DOM: dispara estos callbacks y aquí actualizamos
// botones, mensaje de estado y playhead del piano roll.
playbackCallbacks.onStart = () => {
    libraryPreviewStop();   // la escucha de un canal de la biblioteca se para al pulsar Play
    playBtn.disabled = true;
    stopBtn.disabled = false;
};
playbackCallbacks.onStop = () => {
    playBtn.disabled = false;
};
playbackCallbacks.onPause = () => {
    playBtn.disabled = false;
};
playbackCallbacks.onStepChange = (step) => {
    // Si el panel de acordes está abierto y hay highlight activo, dibujar con él;
    // si no, dibujar solo el playhead.
    if (step >= 0 && state.activeHighlight &&
        document.getElementById('chordPanel')?.classList.contains('open')) {
        drawPianoRollWithHighlightAndPlayhead(
            state.activeHighlight.classes,
            state.activeHighlight.startStep,
            state.activeHighlight.endStep,
            step
        );
    } else {
        drawPianoRollWithPlayhead(step);
    }
};

// ---- BPM en caliente: sincroniza tempoPoints[0] y reinicia interval ----
document.getElementById('bpmInput').addEventListener('change', () => {
    const bpm = parseFloat(document.getElementById('bpmInput').value) || 120;
    if (state.tempoPoints && state.tempoPoints.length) {
        state.tempoPoints[0].bpm = bpm;
        drawTimelineRuler();
    }
    // Refrescar el interval visual con el nuevo tempo sin perder posición
    refreshPlaybackTempo();
});

// ---- Modal de nombre de archivo (Guardar / Exportar MIDI) ----
// Pequeño diálogo reutilizable: muestra un input con el nombre por defecto y
// resuelve con el nombre saneado al confirmar (Enter / botón) o null al cancelar.
let _fileNameOnConfirm = null;   // callback activo del modal

function promptFileName({ title, defaultName, extension, confirmLabel, onConfirm }) {
    const modal = document.getElementById('fileNameModal');
    const input = document.getElementById('fileNameInput');
    const ext   = document.getElementById('fileNameExt');
    const ttl   = document.getElementById('fileNameModalTitle');
    const btn   = document.getElementById('fileNameConfirmBtn');
    if (!modal || !input) return;

    ttl.textContent = title || 'Guardar archivo';
    ext.textContent = extension || '';
    btn.textContent = confirmLabel || 'Guardar';
    input.value     = defaultName || '';
    _fileNameOnConfirm = onConfirm || null;

    modal.style.display = 'flex';
    // Seleccionar el nombre (sin extensión) para sobrescribir cómodamente.
    setTimeout(() => { input.focus(); input.select(); }, 30);
}

function closeFileNameModal() {
    const modal = document.getElementById('fileNameModal');
    if (modal) modal.style.display = 'none';
    _fileNameOnConfirm = null;
}

function _confirmFileName() {
    const input = document.getElementById('fileNameInput');
    const name  = input ? input.value.trim() : '';
    if (!name) { input?.focus(); return; }   // no permitir nombre vacío
    const cb = _fileNameOnConfirm;
    closeFileNameModal();
    cb?.(name);
}

// Wiring del modal: botón confirmar, Enter en el input, Escape para cerrar.
document.getElementById('fileNameConfirmBtn')?.addEventListener('click', _confirmFileName);
document.getElementById('fileNameInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')  { e.preventDefault(); _confirmFileName(); }
    if (e.key === 'Escape') { e.preventDefault(); closeFileNameModal(); }
});
// Click en el fondo oscuro cierra el modal.
document.getElementById('fileNameModal')?.addEventListener('mousedown', (e) => {
    if (e.target.id === 'fileNameModal') closeFileNameModal();
});

/** Abre el diálogo de nombre para guardar el proyecto JSON. */
function promptSaveProject() {
    promptFileName({
        title:       'Guardar proyecto',
        defaultName: defaultProjectName(),
        extension:   '.json',
        confirmLabel: 'Guardar',
        onConfirm:   (name) => saveProject(name),
    });
}

/** Abre el diálogo de nombre para exportar el MIDI. */
function promptExportMidi() {
    promptFileName({
        title:       'Exportar MIDI',
        defaultName: defaultMidiExportName(),
        extension:   '.mid',
        confirmLabel: 'Exportar',
        onConfirm:   (name) => exportMIDI(name),
    });
}

// ---- Botones de persistencia ----
document.getElementById('saveProjectBtn')?.addEventListener('click', () => {
    closeAppMenu();
    promptSaveProject();
});
document.getElementById('loadProjectBtn')?.addEventListener('click', () => {
    document.getElementById('loadProjectInput').click();
});
document.getElementById('loadProjectInput')?.addEventListener('change', (e) => {
    if (e.target.files[0]) loadProject(e.target.files[0]);
});

// ---- Habilitación de toda la UI tras cargar un proyecto ----
// Reúne la habilitación de botones/selectores que antes vivía dentro de
// _applyProjectData (persistence.js). Lee el estado ya poblado.
function _enableAllButtons() {
    // BPM
    const bpmEl = document.getElementById('bpmInput');
    if (bpmEl && state.tempoPoints[0]) bpmEl.value = Math.round(state.tempoPoints[0].bpm);

    // Transporte y herramientas
    playBtn.disabled = false;
    _enableMeasureButtons();
    const abBtn = document.getElementById('abLoopBtn');
    if (abBtn) abBtn.disabled = false;
    document.getElementById('activeNotesBtn').disabled = false;
    const chordPanelBtn = document.getElementById('chordPanelBtn');
    if (chordPanelBtn) chordPanelBtn.disabled = false;

    // Selector de nivel armónico
    const viewSel = document.getElementById('viewLevelSelect');
    if (viewSel) {
        viewSel.disabled = false;
        viewSel.querySelector('option[value="acordes"]').disabled     = (state.currentFusedSegments.length  === 0);
        viewSel.querySelector('option[value="frases"]').disabled      = (state.currentPhraseSegments.length === 0);
        viewSel.querySelector('option[value="respiración"]').disabled = (state.breathingSegments.length     === 0);
        viewSel.value = (state.currentFusedSegments.length > 0) ? 'acordes' : 'pasos';
    }
}

// persistence.js dispara estos callbacks; aquí gestionamos la UI.
projectCallbacks.onApplied      = _enableAllButtons;

// ---- Callbacks de mml-parser.js ----
// El MML importado se añade a la biblioteca como un archivo más (una pista por
// canal); el usuario abre las pistas desde el panel.
mmlCallbacks.onError  = (msg) => { console.error('[mml]', msg); libraryPanelNotice('⚠ MML: ' + msg); };
mmlCallbacks.onLoaded = (result, text, name) => { libraryPanelAddMML(name, text); };

// ---- Inicializar eventos del canvas (editor.js) ----
initCanvasEvents();

// ---- Inicializar carril de velocidades ----
initVelocityLane();

// ---- Inicializar eventos de la columna de notas (piano-roll.js) ----
initNoteLabelsEvents();

// ---- Seek en la regla de compases (timeline-ruler.js) ----
initRulerSeek();

// ---- Minimap panorámico (minimap.js) ----
initMinimap();

// ---- Log ESP32 en ventana emergente ----
/**
 * Handler del checkbox "Interpretar". Acción puntual: al marcar, reescribe
 * velocity + duración de cada nota según su relevancia fusionada (visible y
 * editable), y si el sub-checkbox "Densidad" está activo, omite voces internas
 * poco relevantes en acordes densos. Registra historial → Ctrl+Z revierte. El
 * checkbox se resetea solo: revertir es siempre vía Undo.
 */
/**
 * Botón «Aplicar cambios» del panel ⚙: reescribe velocity/duración del grid
 * según los pesos actuales. Reversible con Ctrl+Z. Antes era el checkbox
 * 🎵 Interpretar de la barra (onInterpretToggle).
 */
async function applyInterpretFromPanel(btn) {
    if (!state.gridData || Object.keys(state.gridData.cells).length === 0) {
        console.warn('[interpret] grid vacío — nada que interpretar');
        return;
    }

    historyPush();  // snapshot ANTES de mutar → Undo restaura los originales
    const { velChanged, durChanged, total } =
        await applyInterpretationToGrid({ dynamics: true, articulation: true });

    if (velChanged === 0 && durChanged === 0) {
        historyUndo();  // revertir el push vacío
        console.warn('[interpret] sin cambios — ¿hay análisis armónico / heat?');
        return;
    }

    console.log(`[interpret] aplicado sobre ${total} notas: ` +
        `${velChanged} vel · ${durChanged} dur (Ctrl+Z para revertir)`);

    // Refrescar grid + carril de velocidades para que se vean los nuevos valores
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawVelocityLane();

    // Feedback breve en el botón
    if (btn) {
        const prev = btn.textContent;
        btn.textContent = '✓ Aplicado';
        setTimeout(() => { btn.textContent = prev; }, 1100);
    }
}

// ── Fase 5: vista previa por color + panel de pesos ──────────────

/** Activa la vista previa por color (pinta cada nota por su relevancia). */
async function _enableInterpretPreview() {
    if (!state.gridData || Object.keys(state.gridData.cells).length === 0) {
        console.warn('[interpret] grid vacío — nada que previsualizar');
        return false;
    }
    state.interpretPreviewActive = true;
    await refreshInterpretPreview();
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    return true;
}

/** Desactiva la vista previa y devuelve el grid a sus colores normales. */
function _disableInterpretPreview() {
    if (!state.interpretPreviewActive) return;
    state.interpretPreviewActive = false;
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
}

/**
 * Muestra/oculta el panel de sliders. Al abrirlo activa la vista previa por
 * color del grid (misma funcionalidad que el antiguo botón 👁); al cerrarlo
 * la desactiva.
 */
async function toggleInterpretWeights() {
    const panel = document.getElementById('interpretWeightsPanel');
    if (!panel) return;
    const btn = document.getElementById('interpretWeightsBtn');
    const show = panel.style.display === 'none' || !panel.style.display;

    if (show) {
        panel.style.display = 'block';
        _syncWeightSliders();
        _syncCleanControls();
        if (btn) btn.classList.add('btn-active');
        await _enableInterpretPreview();
        _refreshCleanCount();   // tras calcular la preview ya hay scores
    } else {
        panel.style.display = 'none';
        if (btn) btn.classList.remove('btn-active');
        _disableInterpretPreview();
    }
}

/** Vuelca los valores actuales de WEIGHTS/RANGE en los sliders y sus etiquetas. */
function _syncWeightSliders() {
    const set = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
        const lbl = document.getElementById(id + 'Val');
        if (lbl) lbl.textContent = Number(val).toFixed(2);
    };
    set('wHeat', WEIGHTS.heat);     set('wChord', WEIGHTS.chord);
    set('wVoice', WEIGHTS.voice);   set('wCadence', WEIGHTS.cadence);
    set('wBreath', WEIGHTS.breath);
    set('rDynFloor', RANGE.dynFloor); set('rDynCeil', RANGE.dynCeil);
    set('rArtFloor', RANGE.artFloor); set('rArtCeil', RANGE.artCeil);
}

/** Refleja state.cleanThreshold / cleanInvert en sus controles del panel. */
function _syncCleanControls() {
    const thr = document.getElementById('cleanThreshold');
    if (thr) thr.value = state.cleanThreshold;
    const inv = document.getElementById('cleanInvert');
    if (inv) inv.checked = state.cleanInvert;
}

/** Slider de peso → actualiza WEIGHTS, etiqueta y vista previa. */
async function onWeightSlider(name, el) {
    setWeight(name, parseFloat(el.value));
    const lbl = document.getElementById(el.id + 'Val');
    if (lbl) lbl.textContent = parseFloat(el.value).toFixed(2);
    if (state.interpretPreviewActive) {
        await refreshInterpretPreview();
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    }
    _refreshCleanCount();   // el recoloreado cambia qué notas caen del corte
}

/** Slider de rango → actualiza RANGE y etiqueta (no afecta a la vista previa). */
function onRangeSlider(name, el) {
    setRange(name, parseFloat(el.value));
    const lbl = document.getElementById(el.id + 'Val');
    if (lbl) lbl.textContent = parseFloat(el.value).toFixed(2);
}

/** Botón «Resetear» del panel ⚙: vuelve los sliders a sus valores por defecto. */
async function resetInterpretWeights(btn) {
    resetWeightsAndRanges();
    _syncWeightSliders();   // reflejar los valores por defecto en los sliders
    if (state.interpretPreviewActive) {
        await refreshInterpretPreview();
        drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    }
    if (btn) {
        const prev = btn.textContent;
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = prev; }, 900);
    }
    _refreshCleanCount();   // el recoloreado puede cambiar cuántas caen del corte
}

// ── PASO 3: limpieza de notas por umbral de relevancia ───────────

/** Refresca el contador "se borrarán N / M" según el umbral e invertir actuales. */
function _refreshCleanCount() {
    const span = document.getElementById('cleanCount');
    if (!span) return;
    if (!state.gridData || Object.keys(state.gridData.cells).length === 0) {
        span.textContent = '';
        return;
    }
    const { doomed, total } = notesToCleanByRelevance({
        threshold: state.cleanThreshold,
        invert:    state.cleanInvert,
    });
    span.textContent = `−${doomed.size} / ${total}`;
    span.style.color = doomed.size > 0 ? '#ff8866' : 'var(--c-text3)';
}

/** Slider de umbral → guarda la posición y refresca el contador. */
function onCleanThresholdSlider(el) {
    state.cleanThreshold = parseFloat(el.value);
    _refreshCleanCount();
}

/** Checkbox "Invertir" → guarda el lado a borrar y refresca el contador. */
function onCleanInvertToggle(el) {
    state.cleanInvert = !!el.checked;
    _refreshCleanCount();
}

/**
 * Botón «🧹 Limpiar notas»: borra del grid las notas del lado condenado del
 * umbral. Reversible con Ctrl+Z. Reanaliza la armonía y redibuja todo.
 */
function cleanNotesFromPanel(btn) {
    if (!state.gridData || Object.keys(state.gridData.cells).length === 0) {
        console.warn('[clean] grid vacío — nada que limpiar');
        return;
    }

    historyPush();  // snapshot ANTES de borrar → Ctrl+Z restaura
    const { removed, total } = cleanByRelevance({
        threshold: state.cleanThreshold,
        invert:    state.cleanInvert,
    });

    if (removed === 0) {
        historyUndo();  // revertir el push vacío
        console.warn('[clean] sin notas en el lado del umbral');
        return;
    }

    console.log(`[clean] borradas ${removed} de ${total} notas ` +
        `(umbral ${state.cleanThreshold.toFixed(2)}${state.cleanInvert ? ', invertido' : ''}; Ctrl+Z revierte)`);

    // Reanálisis armónico (debounced) sobre el grid ya adelgazado
    scheduleHarmonicAnalysis();

    // Refrescar vista previa de color (el score cambió) + grid + carril + contador
    if (state.interpretPreviewActive) refreshInterpretPreview();
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    drawVelocityLane();
    _refreshCleanCount();

    if (btn) {
        const prev = btn.textContent;
        btn.textContent = `✓ −${removed}`;
        setTimeout(() => { btn.textContent = prev; }, 1100);
    }
}

function openEsp32LogWindow() {
    const mode = document.getElementById('connModeSelect')?.value || 'wifi';

    const _isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const _CSS = _isLight
        ? `*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:monospace;background:#f4f4f8;color:#1a1a2e;display:flex;flex-direction:column;height:100vh;padding:8px;gap:6px;}
#tb{display:flex;gap:6px;align-items:center;flex-shrink:0;}
button{background:#e0e0ec;border:1px solid #bbb;color:#333;border-radius:4px;padding:3px 10px;cursor:pointer;font-size:11px;}
button:hover{background:#c8c8e0;color:#000;}
#L{flex:1;overflow-y:auto;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-all;background:#ffffff;border:1px solid #ccc;border-radius:4px;padding:8px;color:#1a6630;}
#cmd{display:flex;gap:6px;align-items:center;flex-shrink:0;padding-top:4px;border-top:1px solid #ccc;}
#cmdInput{flex:1;background:#ffffff;border:1px solid #bbb;color:#1a1a2e;font-family:monospace;font-size:11px;padding:4px 8px;border-radius:4px;outline:none;}
#cmdInput:focus{border-color:#3355bb;}
button.ok{border-color:#3a8a5a;color:#1a6a3a;}
button.danger{border-color:#bb4444;color:#9a1a1a;}`
        : `*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:monospace;background:#111122;color:#00ff88;display:flex;flex-direction:column;height:100vh;padding:8px;gap:6px;}
#tb{display:flex;gap:6px;align-items:center;flex-shrink:0;}
button{background:#1a1a33;border:1px solid #445;color:#aaa;border-radius:4px;padding:3px 10px;cursor:pointer;font-size:11px;}
button:hover{background:#2a2a55;color:#fff;}
#L{flex:1;overflow-y:auto;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-all;background:#080816;border:1px solid #2a2a44;border-radius:4px;padding:8px;}
#cmd{display:flex;gap:6px;align-items:center;flex-shrink:0;padding-top:4px;border-top:1px solid #2a2a44;}
#cmdInput{flex:1;background:#080816;border:1px solid #334;color:#adf;font-family:monospace;font-size:11px;padding:4px 8px;border-radius:4px;outline:none;}
#cmdInput:focus{border-color:#6688cc;}
button.ok{border-color:#44aa66;color:#aaffaa;}
button.danger{border-color:#aa4444;color:#ffaaaa;}`;

    if (mode === 'serial') {
        const w = window.open('', 'ESP32Log', 'width=700,height=500,resizable=yes,scrollbars=yes');
        w.document.write(`<!DOCTYPE html><html><head><title>ESP32 Log (Serie)</title>
<style>${_CSS}</style></head><body>
<div id="tb">
  <span style="color:#ff4466;font-weight:bold;font-size:12px;letter-spacing:2px">ESP32 LOG</span>
  <span style="font-size:10px;color:#44aaff;">Serie (COM)</span>
  <button onclick="autoScroll=!autoScroll;this.textContent=autoScroll?'▼ Auto':'— Fijo'">▼ Auto</button>
  <button onclick="window.opener._serialLog='';prev='';document.getElementById('L').textContent=''">🗑 Limpiar</button>
  <button onclick="setWifi()" title="Conecta el ESP32 a una red WiFi" class="ok">＋ WiFi</button>
  <button onclick="resetWifi()" title="Borra la red WiFi del ESP32 y lo reinicia en modo AP" class="danger">⟳ Reset WiFi</button>
</div>
<pre id="L"></pre>
<div id="cmd">
  <span style="font-size:10px;opacity:.5;white-space:nowrap;">CMD&nbsp;→</span>
  <input id="cmdInput" type="text" placeholder="ej: m 0; o 375; t 80; v 100; t 150; v 0; p;"
         onkeydown="if(event.key==='Enter')sendCmd()">
  <button onclick="sendCmd()">Enviar</button>
</div>
<script>
var autoScroll=true,prev='';
function u(){
  try{
    var log=window.opener._serialLog||'';
    if(log===prev)return;
    var l=document.getElementById('L');
    if(log.startsWith(prev)){l.textContent+=log.slice(prev.length);}else{l.textContent=log;}
    prev=log;
    if(autoScroll)l.scrollTop=l.scrollHeight;
  }catch(e){
    document.getElementById('L').textContent='⚠ Sin conexión con la ventana principal de midiGrid.';
  }
}
function sendCmd(){
  var inp=document.getElementById('cmdInput');
  var cmd=inp.value.trim();
  if(!cmd)return;
  try{window.opener.sendCommand(cmd);inp.select();}catch(e){alert('Sin conexión con la ventana principal.');}
}
function resetWifi(){
  if(!confirm('¿Resetear la WiFi del ESP32?\\n\\nBorrará la red guardada y reiniciará en modo AP (midiGrid-Setup / 192.168.4.1).\\n\\nTras esto tendrás que reconectar tu dispositivo a la red "midiGrid-Setup".'))return;
  try{
    window.opener.sendCommand('R;');
    alert('Comando enviado por serie. El ESP32 se reiniciará en modo AP (midiGrid-Setup / 192.168.4.1).');
  }catch(e){alert('Sin conexión con la ventana principal de midiGrid.');}
}
function setWifi(){
  var ssid=prompt('Nombre de la red WiFi (SSID) a la que conectar el ESP32:');
  if(ssid===null||ssid.trim()==='')return;
  ssid=ssid.trim();
  if(ssid.indexOf('|')!==-1||ssid.indexOf(';')!==-1){alert('El SSID no puede contener los caracteres "|" ni ";".');return;}
  var pass=prompt('Contraseña de "'+ssid+'" (deja vacío si es abierta):')||'';
  if(pass.indexOf('|')!==-1||pass.indexOf(';')!==-1){alert('La contraseña no puede contener los caracteres "|" ni ";".');return;}
  if(!confirm('El ESP32 guardará "'+ssid+'" y se reiniciará para conectar.\\n\\nSi conecta, tomará una IP de esa red (míralo en el monitor serie).\\nSi falla, volverá al AP midiGrid-Setup (192.168.4.1).'))return;
  try{
    window.opener.sendCommand('W '+ssid+'|'+pass+';');
    alert('Comando enviado por serie. El ESP32 se reiniciará; revisa el monitor serie para ver la nueva IP.');
  }catch(e){alert('Sin conexión con la ventana principal de midiGrid.');}
}
setInterval(u,300);u();
<\/script></body></html>`);
        w.document.close();
        return;
    }

    // Modo WiFi: fetch al endpoint /logs del firmware
    const ip = document.getElementById('esp32IpInput')?.value?.trim() || ESP32_IP;
    const w  = window.open('', 'ESP32Log', 'width=700,height=500,resizable=yes,scrollbars=yes');
    w.document.write(`<!DOCTYPE html><html><head><title>ESP32 Log</title>
<style>${_CSS}</style></head><body>
<div id="tb">
  <span style="color:#ff4466;font-weight:bold;font-size:12px;letter-spacing:2px">ESP32 LOG</span>
  <span style="font-size:10px;color:#556;">${ip}</span>
  <button onclick="autoScroll=!autoScroll;this.textContent=autoScroll?'▼ Auto':'— Fijo'">▼ Auto</button>
  <button onclick="document.getElementById('L').textContent='';seen=''">🗑 Limpiar</button>
  <button onclick="setWifi()" title="Conecta el ESP32 a una red WiFi" class="ok">＋ WiFi</button>
  <button onclick="resetWifi()" title="Borra la red WiFi del ESP32 y lo reinicia en modo AP" class="danger">⟳ Reset WiFi</button>
</div>
<pre id="L"></pre>
<div id="cmd">
  <span style="font-size:10px;opacity:.5;white-space:nowrap;">CMD&nbsp;→</span>
  <input id="cmdInput" type="text" placeholder="ej: m 0; o 375; t 80; v 100; t 150; v 0; p;"
         onkeydown="if(event.key==='Enter')sendCmd()">
  <button onclick="sendCmd()">Enviar</button>
</div>
<script>
var autoScroll=true,seen='';
function u(){
  fetch('http://${ip}/logs').then(r=>r.text()).then(d=>{
    if(d===seen)return;
    var l=document.getElementById('L');
    if(d.startsWith(seen)){l.textContent+=d.slice(seen.length);}else{l.textContent=d;}
    seen=d;
    if(autoScroll)l.scrollTop=l.scrollHeight;
  }).catch(function(e){
    var l=document.getElementById('L');
    l.textContent='⚠ Sin conexión con ${ip}/logs\\n'+(e&&e.message?e.message:'')+'\\n\\nComprueba que el ESP32 esté encendido y accesible en esa IP.';
    seen='';
  });
}
function sendCmd(){
  var inp=document.getElementById('cmdInput');
  var cmd=inp.value.trim();
  if(!cmd)return;
  try{window.opener.sendCommand(cmd);inp.select();}catch(e){alert('Sin conexión con la ventana principal.');}
}
function resetWifi(){
  if(!confirm('¿Resetear la WiFi del ESP32?\\n\\nBorrará la red guardada y reiniciará en modo AP (midiGrid-Setup / 192.168.4.1).\\n\\nTras esto tendrás que reconectar tu dispositivo a la red "midiGrid-Setup".'))return;
  fetch('http://${ip}/resetwifi').then(function(r){return r.text();}).then(function(t){
    alert(t||'ESP32 reiniciando en modo AP.\\nConéctate a la red "midiGrid-Setup" y usa 192.168.4.1');
  }).catch(function(){
    alert('No se pudo contactar con ${ip}/resetwifi.\\nSi ya se reinició, conéctate a "midiGrid-Setup" (192.168.4.1).');
  });
}
function setWifi(){
  var ssid=prompt('Nombre de la red WiFi (SSID) a la que conectar el ESP32:');
  if(ssid===null||ssid.trim()==='')return;
  var pass=prompt('Contraseña de "'+ssid.trim()+'" (deja vacío si es abierta):')||'';
  if(!confirm('El ESP32 guardará "'+ssid.trim()+'" y se reiniciará para conectar.\\n\\nSi conecta, tomará una IP de esa red (míralo en el monitor serie).\\nSi falla, volverá al AP midiGrid-Setup (192.168.4.1).'))return;
  var url='http://${ip}/setwifi?ssid='+encodeURIComponent(ssid.trim())+'&pass='+encodeURIComponent(pass);
  fetch(url).then(function(r){return r.text();}).then(function(t){
    alert(t||'Red guardada. ESP32 reiniciando...');
  }).catch(function(){
    alert('No se pudo contactar con ${ip}/setwifi.\\nSi ya se reinició, revisa el monitor serie para ver la nueva IP.');
  });
}
setInterval(u,600);u();
<\/script></body></html>`);
    w.document.close();
}

// ---- Inicializar MIDI.js y SoundFont ----
function initMIDI() {
    MIDI.loadPlugin({
        soundfontUrl: "./MIDI.js/examples/soundfont/",
        instrument:   state.currentInstrument,
        onsuccess: () => {
            state.soundfontLoaded = true;
            console.log("MIDI.js: SoundFont cargado.");

            // H1: conectar con el ESP32 una vez el audio está listo
            initWebSocket();
        },
        onerror: (err) => {
            console.error("Error SoundFont (reproducción de audio desactivada):", err);
            // Intentar conectar igualmente — los servos funcionan sin audio
            initWebSocket();
        }
    });
}

initMIDI();
initAudioUnlock();        // iPhone/iPad: reactivar el audio de MIDI.js en el primer toque
initChordPanelRepeat();   // casilla "Repetir" del panel de acordes

// ---- Biblioteca MIDI: panel lateral + archivos guardados en el navegador ----
initLibraryPanel();
// Biblioteca vacía (primera visita, incógnito…) → importar los MIDI de ejemplo de elper.es
libraryInit().then(libraryPanelRefresh).then(libraryPanelLoadDefaults);

// ---- Auto-STOP cuando ESP32 termina reproducción ----
state.onStoppedCallback = () => {
    console.log('[onStoppedCallback] ESP32 terminó reproducción → ejecutar stop()');
    stop();
};

// ---- Modal de ayuda ----
function showHelpModal() {
    const m = document.getElementById('helpModal');
    m.style.display = 'flex';
    // Cerrar al pulsar fuera del panel interior
    m.onclick = (e) => { if (e.target === m) closeHelpModal(); };
}

function closeHelpModal() {
    document.getElementById('helpModal').style.display = 'none';
}

// "Foco" de la regla / minimap / grid para Enter = Play/Stop: se activa al
// pulsar en ellos y se pierde al pulsar en cualquier otro sitio. (Son canvas
// que no reciben foco real: sus mousedown hacen preventDefault.)
let _timelineFocus = false;
document.addEventListener('pointerdown', (e) => {
    _timelineFocus = !!e.target.closest?.('.ruler-wrapper, .minimap-wrapper, #gridScroll');
}, true);

// Cerrar con Escape · Undo/Redo con Ctrl+Z / Ctrl+Y · Selección con Delete/Ctrl+C
document.addEventListener('keydown', (e) => {
    const sel = getSelectionState();   // { selCells:[...], selActive }
    const hasSel = sel.selCells.length > 0;

    // F1: abrir la ayuda (también desde el menú ❓ Ayuda)
    if (e.key === 'F1') {
        e.preventDefault();
        showHelpModal();
        return;
    }

    // Escape: primero limpia selección si la hay, luego cierra modal
    if (e.key === 'Escape') {
        if (sel.selActive || hasSel) { selectionClear(); return; }
        closeHelpModal();
        return;
    }

    // No interceptar atajos de edición cuando el foco está en un campo de texto
    const inInput = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable;
    if (inInput) return;

    // Enter = Play / Stop, solo si lo último que se pulsó fue la regla, el
    // minimap o el grid (también con el panel de acordes abierto: toca el
    // grid / el bucle, no el acorde). preventDefault evita que un botón con
    // el foco (p. ej. ▶ tras pulsarlo) reciba también el clic.
    if (e.key === 'Enter' && _timelineFocus && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        if (e.target.tagName === 'SELECT') return;
        e.preventDefault();
        if (!e.repeat) togglePlay();
        return;
    }

    // B = modo dibujo (arrastrar en vacío crea notas largas). Con el panel Motor
    // abierto las letras tocan motores, así que ahí no se usa.
    if (e.key.toLowerCase() === 'b' && !e.ctrlKey && !e.altKey && !e.metaKey && !state.motorEscalaPanelOpen) {
        e.preventDefault();
        toggleDrawMode();
        return;
    }

    // L = encender/apagar el bucle (la región se conserva)
    if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.altKey && !e.metaKey && !state.motorEscalaPanelOpen) {
        e.preventDefault();
        toggleLoopAB();
        return;
    }

    // Ctrl+L = bucle sobre las notas seleccionadas (redondeado a tiempos) y activarlo
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        if (!hasSel) return;
        let a = Infinity, b = -Infinity;
        for (const k of sel.selCells) {
            const cell = state.gridData.cells[k];
            if (!cell) continue;
            const s = parseInt(k.split(',')[1]);
            a = Math.min(a, s);
            b = Math.max(b, s + (cell.duration || 1));
        }
        if (!(b > a)) return;
        const spb = state.currentTimeSig?.stepsPerBeat || 4;
        setLoopRegion(Math.floor(a / spb) * spb, Math.ceil(b / spb) * spb);
        return;
    }

    // Mover la selección por el grid con las flechas:
    //   ←/→ = ±1 paso · ↑/↓ = ±1 semitono · Shift+↑/↓ = ±1 octava (12 semitonos)
    if (hasSel && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        let dStep = 0, dRow = 0;
        const oct = e.shiftKey ? 12 : 1;
        if      (e.key === 'ArrowLeft')  dStep = -1;
        else if (e.key === 'ArrowRight') dStep =  1;
        else if (e.key === 'ArrowUp')    dRow  = -oct;   // ↑ = subir en pantalla = más agudo (filas de agudo a grave)
        else if (e.key === 'ArrowDown')  dRow  =  oct;
        if (moveSelection(dStep, dRow)) { e.preventDefault(); return; }
    }

    // Borrar selección rectangular
    if ((e.key === 'Delete' || e.key === 'Backspace') && hasSel) {
        e.preventDefault();
        selectionDelete();
        return;
    }

    // Copiar selección al portapapeles de fragmentos
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c' && hasSel) {
        selectionCopy();
        return;
    }

    // Pegar fragmento en el playhead (las notas pegadas quedan seleccionadas).
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') {
        if (state._clipboardFragment) {
            e.preventDefault();
            pasteFragment();
            return;
        }
    }

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'z') {
        e.preventDefault();
        historyUndo();
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) {
        e.preventDefault();
        historyRedo();
    }
});

// ---- Conexión ESP32 (modal) ──────────────────────────────────
function _connectEsp32() {
    const mode = document.getElementById('connModeSelect').value;
    if (mode === 'serial') {
        initSerial();
    } else {
        initWebSocket();
    }
}

/**
 * Los dos checkboxes WiFi/Serie del modal ESP32 son mutuamente excluyentes
 * (se comportan como radios). Al cambiar, actualiza el select oculto
 * #connModeSelect (que sigue siendo la fuente de verdad para _connectEsp32,
 * openEsp32LogWindow, etc.) y desconecta el canal anterior.
 */
function _onConnModeCheckChange(mode) {
    const wifiCk   = document.getElementById('connModeWifiCheck');
    const serialCk = document.getElementById('connModeSerialCheck');
    if (mode === 'wifi')   serialCk.checked = false;
    if (mode === 'serial') wifiCk.checked   = false;
    // Ninguno marcado tras destildar el activo → forzar el otro (excluyente, no vacío)
    if (!wifiCk.checked && !serialCk.checked) {
        if (mode === 'wifi') serialCk.checked = true; else wifiCk.checked = true;
    }
    const finalMode = wifiCk.checked ? 'wifi' : 'serial';

    document.getElementById('connModeSelect').value = finalMode;
    document.getElementById('esp32IpLabel').style.display = finalMode === 'wifi' ? '' : 'none';

    if (finalMode === 'serial') closeWebSocket();
    if (finalMode === 'wifi')   closeSerial();
    _tpSlider(0);   // resetear offset del panel Escala al cambiar de modo
}

/** Abre/cierra el modal de conexión ESP32. */
function toggleEsp32Modal(show) {
    const m = document.getElementById('esp32Modal');
    const open = show !== undefined ? show : (m.style.display !== 'flex');
    m.style.display = open ? 'flex' : 'none';
}

// ============================================================
// Exposición en window — atributos onclick del HTML y llamadas
// cruzadas `typeof X === 'function'` desde otros módulos.
// ============================================================
Object.assign(window, {
    // estado compartido (handlers inline lo mutan)
    state,

    // datos / análisis
    loadMIDIFile, toggleLibraryPanel,
    loadMMLText, openMMLImportModal, closeMMLImportModal,
    performHarmonicAnalysis, performHarmonicAnalysisFromGrid,
    getHarmonicSegments, detectKey, findChord, analyzeChordsOnSegments,
    fuseSegments, detectPhrases, getChordFunction, detectInversion,
    exportMIDI, promptExportMidi, promptSaveProject, closeFileNameModal,

    // piano roll
    buildGridFromChannel, drawPianoRoll, drawPianoRollWithPlayhead,
    drawPianoRollWithHighlightAndPlayhead, drawPianoRollWithHighlight,
    drawNoteLabels, initNoteLabelsEvents, toggleNewGridPanel,
    _doLoadBlankGrid, loadBlankGrid, applyZoom, zoom, addMeasures, removeMeasures,
    _enableMeasureButtons,

    // regla
    drawTimelineRuler, toggleTempoEditMode, toggleLoopAB,
    updateRulerPlayhead, _updateAbBtn, setLoopRegion, clearLoopRegion,

    // minimap / velocidades / calor
    drawMinimap, toggleVelocityLane, drawVelocityLane,
    calcularHeatScores, _refreshHeatMap, calcularBreathingPoints,
    applyInterpretFromPanel, toggleInterpretWeights, resetInterpretWeights,
    onWeightSlider, onRangeSlider,
    onCleanThresholdSlider, onCleanInvertToggle, cleanNotesFromPanel,

    // acordes
    drawChordRow, toggleChordPanel, onChordBlockClick, _selectChordAtStep,
    _updateChordPanelFromPlayback, _activeSegments, _playSegmentLoop,
    _startNextBatch, _toggleAutoAdvance, _cpanelPlayLoop, _cpanelPrevChord,
    _cpanelNextChord,

    // notas activas
    activeNotesPanelToggle, activeNotesPanelRefresh,

    // reproducción
    play, pause, stop, seekToStep, MS_PER_STEP, _bpmAtStep,

    // historial / edición
    historyPush, historyUndo, historyRedo, historyClear,
    copyFragment, pasteFragment, moveSelection, deleteFragment,
    selectionDelete, selectionCopy, selectionClear, _updateFragmentButtons, toggleDrawMode,

    // persistencia / recientes
    saveProject, loadProject, _applyProjectData,
    recentFilesAdd, toggleRecentInMenu, recentFilesLoad, recentFilesClear,

    // tabs
    tabSwitch, tabNew, tabNewWithDialog, tabClose, tabMarkFileLoaded, tabMarkDirty,

    // tema / transposición
    setTheme, toggleTheme, toggleTransposePanel, _sliderRange,

    // hardware
    initWebSocket, sendCommand, sendStop, closeWebSocket, retryWebSocket,
    initSerial, closeSerial,
    buildFullSequence, buildRemainingSequence, buildRangeSequence,
    buildLedMappingCmd, validateSequenceSize,
    comprimirAMotores,
    MOTOR_MAP, motorForNote, motorMapUI, motorMapExport, motorMapImport,
    toggleMotorMapPanel, ledForNote, _mmReleaseAllNotes,
    _renderMotorMapPanelRows, _renderMotorMapRows, _mmListenForKey, _mmEdit,

    // entry-point local
    openEsp32LogWindow, showHelpModal, closeHelpModal,
    toggleMotorEscalaPanel, _connectEsp32, _onConnModeCheckChange, toggleEsp32Modal,
    toggleAppMenu, closeAppMenu, comprimirTabActual,
});

// ============================================================
// Documento por defecto: al cargar la página (o F5) se crea un grid
// vacío en 4/4 con 8 compases sobre el tab inicial, listo para editar.
// ============================================================
function _initDefaultDocument() {
    _doLoadBlankGrid(8);   // 8 compases en 4/4 (16 pasos/compás)
    // Mismo zoom que al abrir una pista de la biblioteca
    applyZoom(LIBRARY_OPEN_ZOOM.stepWidth, LIBRARY_OPEN_ZOOM.rowHeight);
    const gs = document.getElementById('gridScroll');
    if (gs) gs.scrollLeft = 0;
}

if (document.readyState === 'loading') {
    // Esperar a que tabs.js haya renderizado el tab inicial en DOMContentLoaded.
    document.addEventListener('DOMContentLoaded', _initDefaultDocument);
} else {
    _initDefaultDocument();
}
