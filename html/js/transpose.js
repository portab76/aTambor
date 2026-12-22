// ============================================================
// transpose.js — Panel de transposición de escala en tiempo real
// Depende de: state.js, motor-map.js, esp32-sequencer.js
//
// API pública:
//   toggleTransposePanel()  — muestra/oculta el panel desplegable
// ============================================================

import { state } from './state.js';
import { MOTOR_MAP, _renderMotorMapPanelRows } from './motor-map.js';
import { buildLedMappingCmd } from './esp32-sequencer.js';
import { sendCommand } from './ws-connector.js';
import { toggleMotorEscalaPanel } from './motor-escala-panel.js';

// ── Constantes ────────────────────────────────────────────────
const NOTE_NAMES  = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const SHARP_NOTES = new Set([1, 3, 6, 8, 10]);

// Rango del piano (6 octavas). piano-roll.js lo usa también para el grid vacío.
export const PIANO_MIN_NOTE = 24;   // C1
export const PIANO_MAX_NOTE = 95;   // B6

const WHITE_W = 18;
const KEY_H   = 68;
const BLACK_H = 42;
const BLACK_W = 12;

function _isLight()     { return document.documentElement.getAttribute('data-theme') === 'light'; }
function _octave(midi)  { return Math.floor(midi / 12) - 1; }
// Paleta por octava del tema activo (theme.js → window.CANVAS_THEME.octaveColors)
function _octColor(midi){ const oct = Math.max(1, Math.min(6, _octave(midi))); return window.CANVAS_THEME.octaveColors[oct]; }

// ── Layout de teclas ──────────────────────────────────────────
function _buildKeyLayout() {
    const layout = [];
    let whiteX = 0;
    for (let midi = PIANO_MIN_NOTE; midi <= PIANO_MAX_NOTE; midi++) {
        const semi    = midi % 12;
        const isBlack = SHARP_NOTES.has(semi);
        if (isBlack) {
            layout.push({ x: whiteX - Math.round(BLACK_W * 0.6), w: BLACK_W, isBlack: true, midi });
        } else {
            layout.push({ x: whiteX, w: WHITE_W, isBlack: false, midi });
            whiteX += WHITE_W;
        }
    }
    return { layout, totalWidth: whiteX };
}

// ── Render del piano ──────────────────────────────────────────
function _renderPiano(canvas, currentOffset) {
    const { layout, totalWidth } = _buildKeyLayout();
    canvas.width  = totalWidth;
    canvas.height = KEY_H + 2;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const mappedOriginal   = new Set(MOTOR_MAP.map(m => m.note));
    const mappedTransposed = new Set(MOTOR_MAP.map(m => m.note + currentOffset));

    // En oscuro las blancas usan el tono medio (stripe) y las negras el oscuro (bg);
    // en claro bg es el tono más claro, así que se invierte para que las negras sigan siendo más oscuras.
    const light = _isLight();

    // Teclas blancas — color de octava uniforme
    for (const key of layout) {
        if (key.isBlack) continue;
        const midi = key.midi;
        const col  = _octColor(midi);

        ctx.fillStyle = light ? col.bg : col.stripe;
        ctx.fillRect(key.x, 0, key.w - 1, KEY_H);

        ctx.strokeStyle = light ? '#9090b8' : '#1a1a1a';
        ctx.strokeRect(key.x + 0.5, 0.5, key.w - 1.5, KEY_H - 0.5);

        // Etiqueta C de cada octava con el color texto de la paleta
        if (midi % 12 === 0) {
            ctx.fillStyle = col.text;
            ctx.font = '9px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('C' + _octave(midi), key.x + key.w / 2, KEY_H - 3);
        }
    }

    // Teclas negras — el tono más oscuro de la paleta
    for (const key of layout) {
        if (!key.isBlack) continue;
        const col = _octColor(key.midi);

        ctx.fillStyle = light ? col.stripe : col.bg;
        ctx.fillRect(key.x, 0, key.w, BLACK_H);

        ctx.strokeStyle = '#000';
        ctx.strokeRect(key.x + 0.5, 0.5, key.w - 0.5, BLACK_H - 0.5);
    }

    // Línea de puntos SIEMPRE visible: marca las notas activas (motor.note + offset)
    if (MOTOR_MAP.length > 0) {
        const tMin = Math.min(...MOTOR_MAP.map(m => m.note + currentOffset));
        const tMax = Math.max(...MOTOR_MAP.map(m => m.note + currentOffset));
        const minKey = layout.find(k => k.midi === Math.max(PIANO_MIN_NOTE, tMin));
        const maxKey = layout.find(k => k.midi === Math.min(PIANO_MAX_NOTE, tMax));
        if (minKey && maxKey) {
            ctx.strokeStyle = light ? 'rgba(20,20,60,0.85)' : 'rgba(255,255,255,0.85)';
            ctx.lineWidth   = 2;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.rect(minKey.x + 1, 1, maxKey.x + maxKey.w - minKey.x - 2, KEY_H);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.lineWidth = 1;
        }
    }
}

// ── Etiqueta de rango ─────────────────────────────────────────
function _rangeLabel(offset) {
    if (!MOTOR_MAP || MOTOR_MAP.length === 0) return '(sin motor map)';
    const notes = MOTOR_MAP.map(m => m.note);
    const minN  = Math.min(...notes);
    const maxN  = Math.max(...notes);
    function noteName(n) {
        return NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
    }
    const orig = noteName(minN) + ' – ' + noteName(maxN);
    if (offset === 0) return `Rango original: ${orig}`;
    const dir  = offset > 0 ? `+${offset}` : `${offset}`;
    return `Original: ${orig}  →  ${dir} st: ${noteName(minN + offset)} – ${noteName(maxN + offset)}`;
}

// ── Rango dinámico del slider ─────────────────────────────────
export function _sliderRange() {
    if (!MOTOR_MAP || MOTOR_MAP.length === 0) return { min: -24, max: 24 };
    const notes = MOTOR_MAP.map(m => m.note);
    return {
        min: PIANO_MIN_NOTE - Math.min(...notes),
        max: PIANO_MAX_NOTE - Math.max(...notes),
    };
}

// ── Hot-apply ─────────────────────────────────────────────────
// Solo actualiza el mapping LED en el firmware (sin movimientos).
// Los motores se transpondrán en el próximo Play.
function _applyTranspose(newOffset) {
    state.transposeOffset = newOffset;
    if ((state.wsConnected || state._serialActive) && MOTOR_MAP.length) {
        const ledCmd = buildLedMappingCmd(MOTOR_MAP);
        if (ledCmd) sendCommand('APPEND\n' + ledCmd);
    }
}

// ── Actualizar UI ─────────────────────────────────────────────
function _tpRefreshUI(offset) {
    const canvas = document.getElementById('transposePianoCanvas');
    const label  = document.getElementById('transposeRangeLabel');
    const valLbl = document.getElementById('transposeValueLabel');
    const slider = document.getElementById('transposeSlider');
    if (canvas) _renderPiano(canvas, offset);
    if (label)  label.textContent = _rangeLabel(offset);
    if (valLbl) valLbl.textContent = (offset > 0 ? '+' : '') + offset;
    if (slider) slider.value = offset;
}

// ── Handlers (exportados + en window para los onclick del HTML) ─
export function _tpSlider(val) {
    const offset = parseInt(val, 10);
    _applyTranspose(offset);
    _tpRefreshUI(offset);
    _renderMotorMapPanelRows();   // tabla Servos + mini teclado: notas y colores de la escala nueva
}

export function _tpShift(delta, absolute) {
    const current = state.transposeOffset || 0;
    const { min, max } = _sliderRange();
    const offset = absolute ? delta : Math.max(min, Math.min(max, current + delta));
    _applyTranspose(offset);
    _tpRefreshUI(offset);
    _renderMotorMapPanelRows();
}

window._tpSlider = _tpSlider;
window._tpShift  = _tpShift;

// Redibujar el piano con la paleta nueva al cambiar de tema (sin reenviar al ESP32)
document.addEventListener('themechange', () => {
    if (state.motorEscalaPanelOpen) _tpRefreshUI(state.transposeOffset || 0);
});

// ── API pública ───────────────────────────────────────────────
export function toggleTransposePanel() {
    toggleMotorEscalaPanel('escala');
}
