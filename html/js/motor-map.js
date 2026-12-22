// ============================================================
// motor-map.js — Mapeo MIDI note → motor físico ESP32
// Depende de: state.js
//
// API pública:
//   MOTOR_MAP            — array de configuración (editable en runtime)
//   motorForNote(midi)   — devuelve config del motor o null
//   motorMapUI()         — abre/cierra el panel visual de edición
//
// Estructura de cada entrada:
//   { note, name, motor, homePwm, velMin, velMax }
//
//   note     — número de nota MIDI (0-127)
//   name     — nombre legible ("C4", "D#3"...)
//   motor    — índice global del motor en el ESP32 (0-127)
//   homePwm  — posición de reposo del servo (150-600, neutro=375)
//   velMin   — fuerza MÍNIMA del golpe para ESTE motor (escala ESP32 1-100)
//   velMax   — fuerza MÁXIMA del golpe para ESTE motor (escala ESP32 1-100)
//
// El rango [velMin, velMax] de cada motor es la AUTORIDAD sobre cuánta
// fuerza recibe cada golpe: al abrir una canción la velocity MIDI de cada
// nota se reescala al rango del motor que la toca (no hay rango global).
//
// MOTOR_MAP es el único lugar que hay que editar para cambiar
// qué notas MIDI controlan qué solenoides físicos.
// Routing firmware: chip = motor/16,  canal = motor%16
// ============================================================

import { state } from './state.js';
import { sendCommand } from './ws-connector.js';
import { HIT_MS, RETRACT_MS } from './esp32-sequencer.js';
import { toggleMotorEscalaPanel } from './motor-escala-panel.js';
import { historyPush } from './history.js';

// ── Tabla de conversión nombre de nota → número MIDI ──────────
// MIDI: C-1=0, C0=12, C1=24, C2=36, C3=48, C4=60, C5=72 ...
// Convención aTambor: octava 1 = MIDI 24 (C1)
const _NOTE_SEMITONES = { C:0, 'C#':1, 'Db':1, D:2, 'D#':3, 'Eb':3,
                           E:4, F:5, 'F#':6, 'Gb':6, G:7, 'G#':8,
                           'Ab':8, A:9, 'A#':10, 'Bb':10, B:11 };

function _midiNote(noteName, octave) {
    // MIDI C(-1)=0  →  C(oct) = (oct+1)*12 + semitono
    const semi = _NOTE_SEMITONES[noteName];
    if (semi === undefined) return null;
    return (octave + 1) * 12 + semi;
}

// console.log(buildFullSequence(MOTOR_MAP)) <- para ver los comandos de los esp a los motores

// ── Configuración del strip LED WS2812B ───────────────────────
// NUM_LEDS: total de LEDs en el strip (C1–B5 cromático).
export const NUM_LEDS      = 61;
export const LED_BASE_NOTE = _midiNote('C', 1);  // B0 = MIDI 23 → C1 = LED 1; B5 = MIDI 83 → LED 60

// LED index automático: no necesita campo 'led' en MOTOR_MAP.
export function ledForNote(midiNote) {
    return midiNote - LED_BASE_NOTE;   // C1→1 … B5→60
}

// ── E1 — MOTOR_MAP ────────────────────────────────────────────
// Solo motores físicos (solenoides). Sin campo 'led' — se calcula con ledForNote(note).
// VEL_MIN_DEFAULT / VEL_MAX_DEFAULT: rango de fuerza por defecto (escala ESP32 1-100)
// que toma un motor que aún no tiene velMin/velMax propios.
export const VEL_MIN_DEFAULT = 20;
export const VEL_MAX_DEFAULT =  40;

// Teclas del ordenador (teclado español): un piano continuo de 32 notas
// C2–G4 sin repeticiones. Blancas en la fila de abajo, negras en la de encima,
// con huecos donde el piano no tiene negra (mi-fa, si-do).
//
//   Negras:    s d   g h j   l ñ          2 3 4   6 7   9
//   Blancas:  z x c v b n m , . -        q w e r t y u i o
//             C2 ............... E3      F3 ............. G4
//
// Se evitan ` y ´ (a la derecha de P y de Ñ): en teclado español son teclas muertas.
// Si cambias este reparto, sube _MM_KEYS_VERSION para que se aplique a quien
// ya tenga teclas guardadas en localStorage.
export let MOTOR_MAP = [

    
    // Octava 2 (C2–B2): motores 0–11

    
  { note: _midiNote('C',   2), name: 'C2',  motor:  0, homePwm: 375, muted: false, key: 'z', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('C#',  2), name: 'C#2', motor:  7, homePwm: 375, muted: false, key: 's', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('D',   2), name: 'D2',  motor:  1, homePwm: 375, muted: false, key: 'x', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('D#',  2), name: 'D#2', motor:  8, homePwm: 375, muted: false, key: 'd', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('E',   2), name: 'E2',  motor:  2, homePwm: 375, muted: false, key: 'c', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('F',   2), name: 'F2',  motor:  3, homePwm: 375, muted: false, key: 'v', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('F#',  2), name: 'F#2', motor:  9, homePwm: 375, muted: false, key: 'g', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('G',   2), name: 'G2',  motor:  4, homePwm: 375, muted: false, key: 'b', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('G#',  2), name: 'G#2', motor: 10, homePwm: 375, muted: false, key: 'h', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('A',   2), name: 'A2',  motor:  5, homePwm: 375, muted: false, key: 'n', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('A#',  2), name: 'A#2', motor: 11, homePwm: 375, muted: false, key: 'j', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('B',   2), name: 'B2',  motor:  6, homePwm: 375, muted: false, key: 'm', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },


  { note: _midiNote('C',   3), name: 'C3',  motor:  16, homePwm: 375, muted: false, key: ',', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('C#',  3), name: 'C#3', motor:  12, homePwm: 375, muted: false, key: 'l', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('D',   3), name: 'D3',  motor:  17, homePwm: 375, muted: false, key: '.', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('D#',  3), name: 'D#3', motor:  13, homePwm: 375, muted: false, key: 'ñ', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('E',   3), name: 'E3',  motor:  18, homePwm: 375, muted: false, key: '-', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('F',   3), name: 'F3',  motor:  19, homePwm: 375, muted: false, key: 'q', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('F#',  3), name: 'F#3', motor:  14, homePwm: 375, muted: false, key: '2', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('G',   3), name: 'G3',  motor:  20, homePwm: 375, muted: false, key: 'w', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('G#',  3), name: 'G#3', motor:  15, homePwm: 375, muted: false, key: '3', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('A',   3), name: 'A3',  motor:  21, homePwm: 375, muted: false, key: 'e', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('A#',  3), name: 'A#3', motor:  27, homePwm: 375, muted: false, key: '4', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('B',   3), name: 'B3',  motor:  22, homePwm: 375, muted: false, key: 'r', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  /*
  { note: _midiNote('C',   4), name: 'C4',  motor:  28, homePwm: 375, muted: false, key: 't', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('C#',  4), name: 'C#4', motor:  29, homePwm: 375, muted: false, key: '6', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('D',   4), name: 'D4',  motor:  23, homePwm: 375, muted: false, key: 'y', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('D#',  4), name: 'D#4', motor:  30, homePwm: 375, muted: false, key: '7', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('E',   4), name: 'E4',  motor:  24, homePwm: 375, muted: false, key: 'u', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('F',   4), name: 'F4',  motor:  25, homePwm: 375, muted: false, key: 'i', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('F#',  4), name: 'F#4', motor:  31, homePwm: 375, muted: false, key: '9', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
  { note: _midiNote('G',   4), name: 'G4',  motor:  26, homePwm: 375, muted: false, key: 'o', velMin: VEL_MIN_DEFAULT, velMax: VEL_MAX_DEFAULT },
   */


];
// ── Persistencia en localStorage ─────────────────────────────
const _MM_STORAGE_KEY = 'aTambor_motorMap';
// Versión del reparto de teclas por defecto. Si la guardada es anterior, se
// ignoran las teclas guardadas (el resto de campos se conserva) y se aplican
// las del código.
const _MM_KEYS_VERSION     = 2;
const _MM_KEYS_VERSION_KEY = 'aTambor_motorMapKeysVersion';

// Cargar configuración guardada al arrancar (sobreescribe los defaults)
(function _mmLoadFromStorage() {
    try {
        const saved = localStorage.getItem(_MM_STORAGE_KEY);
        if (!saved) return;
        const parsed = JSON.parse(saved);
        if (!Array.isArray(parsed) || parsed.length === 0) return;
        const keysOutdated = Number(localStorage.getItem(_MM_KEYS_VERSION_KEY)) < _MM_KEYS_VERSION;
        // Restaurar solo los campos editables — mantener note/name del default
        parsed.forEach(saved => {
            const entry = MOTOR_MAP.find(m => m.note === saved.note);
            if (!entry) return;
            if (saved.motor   !== undefined) entry.motor   = saved.motor;
            if (saved.led     !== undefined) entry.led     = saved.led;
            if (saved.homePwm !== undefined) entry.homePwm = saved.homePwm;
            if (saved.muted   !== undefined) entry.muted   = saved.muted;
            if (saved.key     !== undefined && !keysOutdated) entry.key = saved.key;
            if (saved.velMin  !== undefined) entry.velMin  = saved.velMin;
            if (saved.velMax  !== undefined) entry.velMax  = saved.velMax;
        });
        if (keysOutdated) {
            localStorage.setItem(_MM_STORAGE_KEY, JSON.stringify(MOTOR_MAP));
            localStorage.setItem(_MM_KEYS_VERSION_KEY, String(_MM_KEYS_VERSION));
            console.log('[motor-map] Teclas actualizadas al nuevo reparto (v' + _MM_KEYS_VERSION + ')');
        }
        console.log('[motor-map] Configuración restaurada desde localStorage');
    } catch(e) {
        console.warn('[motor-map] Error al cargar desde localStorage:', e);
    }
})();

// Guardar MOTOR_MAP completo en localStorage
export function _mmSaveToStorage() {
    try {
        localStorage.setItem(_MM_STORAGE_KEY, JSON.stringify(MOTOR_MAP));
        // Las teclas guardadas a partir de ahora son del reparto actual
        localStorage.setItem(_MM_KEYS_VERSION_KEY, String(_MM_KEYS_VERSION));
    } catch(e) {
        console.warn('[motor-map] Error al guardar en localStorage:', e);
    }
}

// ── Undo/Redo del Motor Map (usado por history.js) ────────────

/** Copia profunda de MOTOR_MAP para el historial. */
export function getMotorMapSnapshot() {
    return MOTOR_MAP.map(m => ({ ...m }));
}

/**
 * Restaura MOTOR_MAP desde un snapshot (mutando en sitio, ya que MOTOR_MAP es
 * un binding `let` que otros módulos importan) y refresca las tablas + storage.
 */
export function restoreMotorMap(snapshot) {
    if (!Array.isArray(snapshot)) return;
    MOTOR_MAP.length = 0;
    for (const m of snapshot) MOTOR_MAP.push({ ...m });
    _mmSaveToStorage();
    _mmRebuildKeyMap();
    _renderMotorMapPanelRows();
    _renderMotorMapRows();
}

/**
 * Edita un campo de una entrada de MOTOR_MAP registrando el cambio en el
 * historial (Ctrl+Z). Punto único por el que pasan las ediciones de la UI
 * (asignación de motor, homePWM, mute…), así el snapshot se toma ANTES de mutar.
 * @param {number} i     índice en MOTOR_MAP
 * @param {string} field 'motor' | 'homePwm' | 'muted' | 'led' | 'key' | 'velMin' | 'velMax'
 * @param {*}      value  nuevo valor
 */
export function _mmEdit(i, field, value) {
    const entry = MOTOR_MAP[i];
    if (!entry) return;
    if (entry[field] === value) return;   // sin cambio → no ensuciar el historial
    historyPush();
    entry[field] = value;
    _mmSaveToStorage();
}

// Exportar configuración como archivo JSON descargable
export function motorMapExport() {
    const json = JSON.stringify(MOTOR_MAP, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = 'motorMap.json';
    a.click();
    URL.revokeObjectURL(url);
}

// Importar configuración desde archivo JSON
export function motorMapImport() {
    const input = document.createElement('input');
    input.type  = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const parsed = JSON.parse(ev.target.result);
                if (!Array.isArray(parsed)) throw new Error('Formato inválido');
                parsed.forEach(saved => {
                    const entry = MOTOR_MAP.find(m => m.note === saved.note);
                    if (!entry) return;
                    if (saved.motor    !== undefined) entry.motor    = saved.motor;
                    if (saved.led      !== undefined) entry.led      = saved.led;
                    if (saved.homePwm  !== undefined) entry.homePwm  = saved.homePwm;
                    if (saved.muted    !== undefined) entry.muted    = saved.muted;
                    if (saved.key      !== undefined) entry.key      = saved.key;
                    if (saved.velMin   !== undefined) entry.velMin   = saved.velMin;
                    if (saved.velMax   !== undefined) entry.velMax   = saved.velMax;
                });
                _mmSaveToStorage();
                _renderMotorMapRows();
                _renderMotorMapPanelRows();
                console.log('[motor-map] Configuración importada desde archivo');
            } catch(err) {
                alert('Error al importar: ' + err.message);
            }
        };
        reader.readAsText(file);
    };
    input.click();
}

// ── E2 — motorForNote ─────────────────────────────────────────
// Devuelve la configuración del motor para una nota MIDI dada,
// o null si esa nota no está mapeada a ningún motor físico.
export function motorForNote(midiNote) {
    const offset = state.transposeOffset || 0;
    return MOTOR_MAP.find(m => m.note === midiNote - offset) ?? null;
}

// ── E3 — motorMapUI ───────────────────────────────────────────
// Abre/cierra el panel de edición del mapeo.
// Cada fila muestra: nota MIDI | nombre | motor# | homePwm | vel | invertido
// Los campos son editables en tiempo real — los cambios se aplican
// inmediatamente en MOTOR_MAP sin recargar la página.

export function motorMapUI() {
    const PANEL_ID = 'motorMapPanel';
    const existing = document.getElementById(PANEL_ID);
    if (existing) { existing.remove(); return; }

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.style.cssText = `
        position: fixed; top: 50%; left: 50%; z-index: 9998;
        transform: translate(-50%, -50%);
        background: #1a1a2e; border: 1px solid #5a5aaa;
        border-radius: 8px; box-shadow: 0 8px 32px #00000099;
        width: 680px; max-height: 80vh;
        display: flex; flex-direction: column;
        font-family: 'Segoe UI', monospace; font-size: 12px; color: #ddd;
    `;

    // ── Header ──
    panel.innerHTML = `
        <div style="background:#2a2a48;padding:10px 14px;border-radius:8px 8px 0 0;
                    display:flex;align-items:center;justify-content:space-between;
                    border-bottom:1px solid #3a3a5a;flex-shrink:0;">
            <span style="font-size:14px;font-weight:bold;color:#fff;">
                Motor Map — MIDI note → ESP32 motor
            </span>
            <div style="display:flex;gap:8px;align-items:center;">
                <button id="mmTestBtn"
                    style="background:#1a5f3a;border:1px solid #2a8a5a;color:#aaffcc;
                           border-radius:4px;padding:3px 10px;cursor:pointer;font-size:11px;">
                    Test motor activo
                </button>
                <button onclick="motorMapExport()"
                    style="background:#2a3a5a;border:1px solid #3a5a8a;color:#aaccff;
                           border-radius:4px;padding:3px 10px;cursor:pointer;font-size:11px;"
                    title="Exportar configuración a JSON">
                    ⬇ Export
                </button>
                <button onclick="motorMapImport()"
                    style="background:#2a3a5a;border:1px solid #3a5a8a;color:#aaccff;
                           border-radius:4px;padding:3px 10px;cursor:pointer;font-size:11px;"
                    title="Importar configuración desde JSON">
                    ⬆ Import
                </button>
                <button onclick="document.getElementById('${PANEL_ID}').remove()"
                    style="background:none;border:none;color:#888;font-size:16px;cursor:pointer;
                           padding:2px 6px;border-radius:4px;">✕</button>
            </div>
        </div>`;

    // ── Tabla ──
    const tableWrap = document.createElement('div');
    tableWrap.style.cssText = 'overflow-y:auto;flex:1;padding:8px 14px;';

    const table = document.createElement('table');
    table.style.cssText = 'width:100%;border-collapse:collapse;';
    table.innerHTML = `
        <thead>
            <tr style="color:#7777aa;font-size:11px;text-transform:uppercase;
                       letter-spacing:.5px;border-bottom:1px solid #3a3a5a;">
                <th style="padding:4px 6px;text-align:left;">MIDI</th>
                <th style="padding:4px 6px;text-align:left;">Nota</th>
                <th style="padding:4px 6px;text-align:left;">Motor</th>
                <th style="padding:4px 6px;text-align:left;">HomePWM</th>
                <th style="padding:4px 6px;text-align:left;" title="Fuerza mínima del golpe (1-100)">Vmín</th>
                <th style="padding:4px 6px;text-align:left;" title="Fuerza máxima del golpe (1-100)">Vmáx</th>
                <th style="padding:4px 6px;text-align:left;">PCA/ch</th>
                <th style="padding:4px 6px;text-align:center;" title="Silenciar motor y nota">Mute</th>
            </tr>
        </thead>
        <tbody id="motorMapTbody"></tbody>`;
    tableWrap.appendChild(table);
    panel.appendChild(tableWrap);
    document.body.appendChild(panel);

    _renderMotorMapRows();

    // Test: enviar un golpe al motor seleccionado (resaltado en la tabla)
    document.getElementById('mmTestBtn').addEventListener('click', () => {
        if (_mmSelectedIdx === null) return;
        mmTestHit(MOTOR_MAP[_mmSelectedIdx]);
    });
}

let _mmSelectedIdx = null;

export function _renderMotorMapRows() {
    const tbody = document.getElementById('motorMapTbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    MOTOR_MAP.forEach((m, i) => {
        const tr = document.createElement('tr');
        tr.style.cssText = `border-bottom:1px solid #2a2a3a;cursor:pointer;
                            ${_mmSelectedIdx === i ? 'background:#2a2a50;' : ''}`;
        tr.addEventListener('click', () => {
            _mmSelectedIdx = i;
            _renderMotorMapRows();
        });

        const pca = Math.floor(m.motor / 16);
        const ch  = m.motor % 16;

        tr.style.opacity = m.muted ? '0.4' : '1';
        const _kl = m.key || '·';
        const { min: vMin, max: vMax } = _mmVelRange(m);
        tr.innerHTML = `
            <td style="padding:3px 6px;color:#aaaadd;">${m.note}</td>
            <td style="padding:3px 6px;font-weight:bold;color:#ddeeff;">${m.name}</td>
            <td style="padding:3px 6px;">${_editCell(i, 'motor',   m.motor,   0, 127)}</td>
            <td style="padding:3px 6px;">${_editCell(i, 'homePwm', m.homePwm, 150, 600)}</td>
            <td style="padding:3px 6px;">${_editCell(i, 'velMin',  vMin, 1, 100)}</td>
            <td style="padding:3px 6px;">${_editCell(i, 'velMax',  vMax, 1, 100)}</td>
            <td style="padding:3px 6px;color:#666;font-size:11px;">PCA${pca}/ch${ch}</td>
            <td style="padding:3px 6px;text-align:center;">
                <input type="checkbox" ${m.muted ? 'checked' : ''}
                    title="Silenciar este motor y nota"
                    onchange="_mmEdit(${i}, 'muted', this.checked);_renderMotorMapRows();_renderMotorMapPanelRows();"
                    onclick="event.stopPropagation();">
            </td>
            <td style="padding:3px 6px;text-align:center;">
                <span style="display:inline-block;min-width:22px;padding:2px 6px;
                             background:${m.key ? '#1a1a3a' : '#111'};
                             border:1px solid ${m.key ? '#5555aa' : '#333'};
                             border-radius:4px;font-family:monospace;font-size:12px;
                             color:${m.key ? '#aaddff' : '#444'};cursor:pointer;
                             user-select:none;"
                      title="Click para asignar tecla"
                      onclick="event.stopPropagation();_mmListenForKey(${i}, this);">
                    ${_kl}
                </span>
            </td>`;
        tbody.appendChild(tr);
    });
}

function _editCell(idx, field, value, min, max) {
    return `<input type="number" value="${value}" min="${min}" max="${max}"
                style="width:56px;background:#0e0e1e;color:#eee;border:1px solid #3a3a5a;
                       border-radius:3px;padding:1px 4px;font-size:11px;"
                onchange="_mmEdit(${idx}, '${field}', parseInt(this.value));
                          document.getElementById('motorMapTbody') && _renderMotorMapRows();
                          _renderMotorMapPanelRows();"
                onclick="event.stopPropagation();">`;
}

// ============================================================
// Panel colapsable integrado en midiGrid.html (I3)
// ============================================================

let _mmPanelSelectedIdx = null;

export function toggleMotorMapPanel() {
    toggleMotorEscalaPanel();
}

// ── Colores arcoíris por octava (uno por tema) ────────────────
// bg: fila normal · hover/sel: fila con ratón / seleccionada · key: tecla blanca mapeada
const _MM_OCT_COLORS = {
    dark: {
        1: { bg: '#1a0505', hover: '#261010', sel: '#331414', key: '#2a0c0c', border: '#8b1a1a', text: '#ff6666', stripe: '#6b0000' },
        2: { bg: '#1a0e05', hover: '#26170c', sel: '#331f10', key: '#2a180a', border: '#8b4a1a', text: '#ff9944', stripe: '#7a3000' },
        3: { bg: '#1a1a05', hover: '#26260c', sel: '#333310', key: '#2a2a0a', border: '#7a7a1a', text: '#dddd44', stripe: '#5a5a00' },
        4: { bg: '#051a05', hover: '#0c260c', sel: '#103310', key: '#0a2a0a', border: '#1a6a1a', text: '#44dd44', stripe: '#0a4a0a' },
        5: { bg: '#050e1a', hover: '#0c1726', sel: '#101f33', key: '#0a182a', border: '#1a4a8b', text: '#4488ff', stripe: '#0a2a6a' },
        6: { bg: '#0e051a', hover: '#170c26', sel: '#1f1033', key: '#180a2a', border: '#4a1a8b', text: '#bb66ff', stripe: '#3a0a6a' },
    },
    light: {
        1: { bg: '#fff0f0', hover: '#ffe0e0', sel: '#ffd0d0', key: '#ffe0e0', border: '#e08888', text: '#a02020', stripe: '#c04040' },
        2: { bg: '#fff4e8', hover: '#ffe8d0', sel: '#ffdcb8', key: '#ffe8d0', border: '#e0a868', text: '#a05a10', stripe: '#c08040' },
        3: { bg: '#fdfbe4', hover: '#fbf6c8', sel: '#f6eea8', key: '#fbf6c8', border: '#c8c060', text: '#807410', stripe: '#a8a040' },
        4: { bg: '#eef8ee', hover: '#dcf0dc', sel: '#c8e8c8', key: '#dcf0dc', border: '#78c078', text: '#206020', stripe: '#50a050' },
        5: { bg: '#ecf2fc', hover: '#d8e6fa', sel: '#c4d8f6', key: '#d8e6fa', border: '#7098d8', text: '#204090', stripe: '#5078c0' },
        6: { bg: '#f6eefc', hover: '#ecdcf8', sel: '#e0c8f4', key: '#ecdcf8', border: '#a878d0', text: '#5a2090', stripe: '#8858b0' },
    },
};

// Colores neutros (teclas/celdas sin motor asignado)
const _MM_NEUTRAL = {
    dark:  { white: '#0e0e1e', whiteLine: '#2a2a4a', black: '#111111', blackLine: '#333333', dim: '#444444', cellBg: '#111111', cellBorder: '#333333' },
    light: { white: '#ffffff', whiteLine: '#c0c4d8', black: '#4a4a5a', blackLine: '#2a2a3a', dim: '#9090a8', cellBg: '#f0f2f8', cellBorder: '#c0c4d8' },
};

function _mmTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function _mmOctaveColor(midiNote) {
    const oct = Math.max(1, Math.min(6, Math.floor(midiNote / 12) - 1));
    const pal = _MM_OCT_COLORS[_mmTheme()];
    return pal[oct] || pal[4];
}

// Re-render al cambiar de tema si el panel está abierto
document.addEventListener('themechange', () => {
    if (state.motorEscalaPanelOpen) _renderMotorMapPanelRows();
});

// ── Escala (transposición) ────────────────────────────────────
// Cada fila es un servo físico con su nota "de fábrica" (m.note). Con la escala
// desplazada ese servo toca m.note + transposeOffset, igual que en motorForNote,
// el secuenciador y los LEDs: el panel muestra, colorea y hace sonar esa nota.
export function mmSoundingNote(entry) {
    return entry.note + (state.transposeOffset || 0);
}

const _MM_NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
function _mmNoteName(n) { return _MM_NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1); }

// ── Sonido de las teclas del panel ───────────────────────────
// Canal propio de MIDI.js: soltar una tecla no corta la misma nota de la
// reproducción (canal 0) ni de la escucha de la biblioteca (canal 15).
const _MM_AUDIO_CH = 14;

/** Prepara el canal de las teclas; false si MIDI.js aún no puede sonar. */
function _mmAudioReady() {
    if (!state.soundfontLoaded || !MIDI.noteOn) return false;
    // MIDI.js asigna a cada canal el instrumento con su número (14 → no cargado):
    // usar el del canal 0 (el soundfont cargado)
    MIDI.programChange?.(_MM_AUDIO_CH, MIDI.channels?.[0]?.instrument ?? 0);
    return true;
}

// ── Teclado miniatura ─────────────────────────────────────────
function _renderMiniKeyboard() {
    const canvas = document.getElementById('mmMiniKeyboard');
    if (!canvas) return;

    // Notas que suenan con la escala actual (nota de fábrica + desplazamiento)
    const allNotes    = MOTOR_MAP.map(mmSoundingNote);
    const mappedNotes = new Set(allNotes);
    // Nota que suena → tecla del ordenador que la toca (se pinta en la tecla)
    const keyOfNote = new Map();
    MOTOR_MAP.forEach(m => { if (m.key) keyOfNote.set(mmSoundingNote(m), m.key.toUpperCase()); });

    // Rango: desde la nota más grave a la más aguda que tocan los servos
    if (allNotes.length === 0) return;
    const minNote = Math.min(...allNotes);
    const maxNote = Math.max(...allNotes);

    // Calcular notas blancas en el rango para dimensionar el canvas
    const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);
    const whiteNotes = [];
    for (let n = minNote; n <= maxNote; n++) {
        if (!BLACK_SEMITONES.has(n % 12)) whiteNotes.push(n);
    }

    const W = canvas.parentElement.clientWidth || 600;
    const keyW = Math.max(8, Math.floor(W / whiteNotes.length));
    const keyH = 70;
    const blackH = 40;
    const blackW = Math.max(5, Math.floor(keyW * 0.6));

    canvas.width  = whiteNotes.length * keyW;
    canvas.height = keyH;
    canvas.style.width  = '100%';
    canvas.style.height = keyH + 'px';

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const neutral = _MM_NEUTRAL[_mmTheme()];

    // Mapa nota → posición X de la tecla blanca
    const whiteX = {};
    whiteNotes.forEach((n, i) => { whiteX[n] = i * keyW; });

    // Dibujar teclas blancas
    whiteNotes.forEach((n) => {
        const x   = whiteX[n];
        const col = _mmOctaveColor(n);
        const mapped = mappedNotes.has(n);

        ctx.fillStyle   = mapped ? col.key : neutral.white;
        ctx.strokeStyle = mapped ? col.border : neutral.whiteLine;
        ctx.lineWidth   = 1;
        ctx.fillRect(x + 1, 0, keyW - 2, keyH);
        ctx.strokeRect(x + 1, 0, keyW - 2, keyH);

        if (mapped) {
            // Franja de color en la parte inferior
            ctx.fillStyle = col.border;
            ctx.fillRect(x + 2, keyH - 6, keyW - 4, 5);
        }

        // Zona libre bajo las teclas negras: letra del ordenador arriba,
        // nombre de la nota (con octava) abajo, sobre la franja de color.
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        const letter = keyOfNote.get(n);
        if (letter && keyW >= 10) {
            ctx.fillStyle = col.text;
            ctx.font      = `bold ${Math.min(14, keyW - 2)}px monospace`;
            ctx.fillText(letter, x + keyW / 2, blackH + 7);
        }
        if (keyW >= 18) {
            ctx.fillStyle = mapped ? col.text : neutral.dim;
            ctx.font      = `${n % 12 === 0 ? 'bold ' : ''}10px monospace`;
            ctx.fillText(_mmNoteName(n), x + keyW / 2, keyH - 11);
        }
    });

    // Dibujar teclas negras encima
    for (let n = minNote; n <= maxNote; n++) {
        if (!BLACK_SEMITONES.has(n % 12)) continue;
        // Encontrar tecla blanca anterior
        let prevWhite = n - 1;
        while (BLACK_SEMITONES.has(prevWhite % 12)) prevWhite--;
        if (whiteX[prevWhite] === undefined) continue;

        const x      = whiteX[prevWhite] + keyW - Math.floor(blackW / 2);
        const col    = _mmOctaveColor(n);
        const mapped = mappedNotes.has(n);

        ctx.fillStyle   = mapped ? col.stripe : neutral.black;
        ctx.strokeStyle = mapped ? col.border : neutral.blackLine;
        ctx.lineWidth   = 1;
        ctx.fillRect(x, 0, blackW, blackH);
        ctx.strokeRect(x, 0, blackW, blackH);

        if (mapped) {
            ctx.fillStyle = col.text;
            ctx.fillRect(x + 2, blackH - 5, blackW - 4, 4);
        }

        // Letra arriba y nombre de la nota debajo, en blanco sobre la negra
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        const letter = keyOfNote.get(n);
        if (letter && blackW >= 8) {
            ctx.fillStyle = '#ffffff';
            ctx.font      = `bold ${Math.min(12, blackW - 2)}px monospace`;
            ctx.fillText(letter, x + blackW / 2, 11);
        }
        if (blackW >= 22) {
            ctx.fillStyle = mapped ? 'rgba(255,255,255,0.85)' : neutral.dim;
            ctx.font      = '9px monospace';
            ctx.fillText(_mmNoteName(n), x + blackW / 2, 26);
        }
    }

    // Guardar layout para hit-test en eventos de ratón
    canvas._whiteNotes  = whiteNotes;
    canvas._whiteX      = whiteX;
    canvas._keyW        = keyW;
    canvas._keyH        = keyH;
    canvas._blackW      = blackW;
    canvas._blackH      = blackH;
    canvas._minNote     = minNote;
    canvas._maxNote     = maxNote;

    // Teclas del ordenador mantenidas: se repintan en cada render (hover,
    // re-render de la tabla…) para que sigan marcadas mientras estén pulsadas.
    _mmPressedNotes.forEach(note => _mmPaintKey(canvas, note, true));

    // Registrar eventos solo una vez
    if (!canvas._eventsRegistered) {
        canvas._eventsRegistered = true;

        canvas.addEventListener('mousemove', (e) => {
            const note = _mmNoteFromMouseEvent(canvas, e);
            if (note === canvas._hoverNote) return;
            canvas._hoverNote = note;

            // Glissando: si el botón está pulsado y la nota cambió → disparar
            if (canvas._pressing && note !== null && note !== canvas._lastPlayedNote) {
                _mmFireNote(canvas, note);
            }

            _renderMiniKeyboard();
            if (note !== null) _mmHighlightKey(note, true);
        });

        canvas.addEventListener('mouseleave', () => {
            canvas._hoverNote = null;
            canvas._pressing  = false;
            _renderMiniKeyboard();
        });

        canvas.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const note = _mmNoteFromMouseEvent(canvas, e);
            if (note === null) return;
            canvas._pressing = true;
            _mmFireNote(canvas, note);
            _mmHighlightKey(note, true);
        });

        canvas.addEventListener('mouseup', () => {
            canvas._pressing      = false;
            canvas._lastPlayedNote = null;
            _renderMiniKeyboard();
        });
    }
}

// ── Render de filas con color por octava ─────────────────────
export function _renderMotorMapPanelRows() {
    const tbody = document.getElementById('motorMapPanelTbody');
    if (!tbody) return;

    // tbody sobrevive a los re-renders (solo se vacía), así que el listener
    // delegado de Enter se registra una única vez.
    if (!tbody._mmEnterNav) {
        tbody.addEventListener('keydown', _mmPanelInputKeydown);
        tbody._mmEnterNav = true;
    }

    tbody.innerHTML = '';
    const neutral = _MM_NEUTRAL[_mmTheme()];
    MOTOR_MAP.forEach((m, i) => {
        const tr  = document.createElement('tr');
        const pca = Math.floor(m.motor / 16);
        const ch  = m.motor % 16;
        const sel = _mmPanelSelectedIdx === i;
        const sounding = mmSoundingNote(m);           // nota que toca con la escala actual
        const col = _mmOctaveColor(sounding);

        tr.style.cursor     = 'pointer';
        tr.style.borderLeft = `3px solid ${col.border}`;
        tr.style.background = sel ? col.sel : col.bg;

        if (sel) tr.classList.add('mm-selected');

        tr.addEventListener('click', () => _mmSelectRow(i, false));
        tr.addEventListener('mouseenter', () => {
            tr.style.background = col.hover;
            _mmHighlightKey(sounding, true);
        });
        tr.addEventListener('mouseleave', () => {
            tr.style.background = sel ? col.sel : col.bg;
            _mmHighlightKey(sounding, false);
        });

        tr.style.opacity = m.muted ? '0.4' : '1';
        const keyLabel = m.key ? m.key.toUpperCase() : '·';
        const { min: vMin, max: vMax } = _mmVelRange(m);
        // Con la escala desplazada: nota que suena + la de fábrica en pequeño
        const shifted = sounding !== m.note;
        const factory = shifted
            ? ` <span style="font-weight:normal;font-size:10px;color:${neutral.dim};" title="Nota de fábrica de este servo">‹${m.name}›</span>`
            : '';
        // Columnas: ▶ | Nota | Tecla | Motor | PCA/ch | HomePWM | Vmín | Vmáx | Mute
        // Los campos numéricos pasan por _mmPanelEdit (guarda + golpe de prueba).
        tr.innerHTML = `
            <td><button class="mm-hit-btn" title="Golpe de prueba (Espacio)"
                onmousedown="event.preventDefault();"
                onclick="event.stopPropagation();_mmRowHit(${i});">▶</button></td>
            <td style="font-weight:bold;color:${col.text};white-space:nowrap;cursor:pointer;"
                title="MIDI ${sounding} · click = golpe de prueba"
                onclick="event.stopPropagation();_mmRowHit(${i});">${shifted ? _mmNoteName(sounding) : m.name}${factory}</td>
            <td id="mm-key-cell-${i}">
                <span style="display:inline-block;min-width:16px;padding:0 5px;text-align:center;
                             background:${m.key ? col.bg : neutral.cellBg};
                             border:1px solid ${m.key ? col.border : neutral.cellBorder};
                             border-radius:4px;font-family:monospace;font-size:12px;font-weight:bold;
                             color:${m.key ? col.text : neutral.dim};cursor:pointer;
                             user-select:none;"
                      title="Click para asignar tecla"
                      onclick="event.stopPropagation();_mmListenForKey(${i}, this);">${keyLabel}</span>
            </td>
            <td><input class="mm-input" type="number" value="${m.motor}" min="0" max="127"
                data-row="${i}" data-field="motor"
                title="Motor ESP32"
                onchange="_mmPanelEdit(${i}, 'motor', parseInt(this.value));"
                onclick="event.stopPropagation();"></td>
            <td style="color:${col.text};font-family:monospace;font-size:11px;font-weight:600;white-space:pre;">PCA${pca}/ch${String(ch).padStart(2, ' ')}</td>
            <td><input class="mm-input" type="number" value="${m.homePwm}" min="150" max="600"
                data-row="${i}" data-field="homePwm"
                onchange="_mmPanelEdit(${i}, 'homePwm', parseInt(this.value));"
                onclick="event.stopPropagation();"></td>
            <td><input class="mm-input" type="number" value="${vMin}" min="1" max="100"
                data-row="${i}" data-field="velMin"
                title="Fuerza mínima del golpe para este motor (1-100)"
                onchange="_mmPanelEdit(${i}, 'velMin', parseInt(this.value));"
                onclick="event.stopPropagation();"></td>
            <td><input class="mm-input" type="number" value="${vMax}" min="1" max="100"
                data-row="${i}" data-field="velMax"
                title="Fuerza máxima del golpe para este motor (1-100)"
                onchange="_mmPanelEdit(${i}, 'velMax', parseInt(this.value));"
                onclick="event.stopPropagation();"></td>
            <td style="text-align:center;">
                <input type="checkbox" ${m.muted ? 'checked' : ''}
                    title="Silenciar este motor y nota"
                    onchange="_mmEdit(${i}, 'muted', this.checked);_renderMotorMapPanelRows();_renderMotorMapRows();"
                    onclick="event.stopPropagation();">
            </td>`;
        tbody.appendChild(tr);
    });

    // Resumen de la Escala visible aunque la sección esté plegada
    const sum = document.getElementById('mmEscalaSummary');
    if (sum) {
        const off = state.transposeOffset || 0;
        sum.textContent = off ? `(${off > 0 ? '+' : ''}${off})` : '';
    }

    _renderMiniKeyboard();
}

// Enter en un campo numérico de la tabla: confirma el valor y pasa el foco
// a la misma columna de la fila de abajo (Shift+Enter → fila de arriba).
// En la última/primera fila confirma y deja el foco en la misma celda.
function _mmPanelInputKeydown(e) {
    if (e.key !== 'Enter') return;
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.dataset.field) return;
    e.preventDefault();

    const tbody = e.currentTarget;
    const field = input.dataset.field;
    const row   = parseInt(input.dataset.row, 10);

    // blur() dispara el 'change' si el valor cambió → _mmEdit + re-render
    // síncrono, que sustituye todos los inputs; por eso se busca el destino después.
    input.blur();

    let target = row + (e.shiftKey ? -1 : 1);
    if (target < 0 || target >= MOTOR_MAP.length) target = row;
    const next = tbody.querySelector(`input[data-field="${field}"][data-row="${target}"]`);
    if (next) {
        next.focus();
        next.select();
    }
}

// ── Prueba rápida de motores ──────────────────────────────────

/** Marca la fila idx como seleccionada sin re-renderizar la tabla. */
function _mmSelectRow(idx, scroll) {
    _mmPanelSelectedIdx = idx;
    const rows = document.querySelectorAll('#motorMapPanelTbody tr');
    rows.forEach((tr, i) => tr.classList.toggle('mm-selected', i === idx));
    if (scroll && rows[idx]) rows[idx].scrollIntoView({ block: 'nearest' });
}

/**
 * Golpe de prueba del motor de la fila idx: selecciona la fila, suena la nota
 * por MIDI.js, golpea (mmTestHit: respeta Mute y Vmín/Vmáx), ilumina la tecla
 * del mini teclado y hace parpadear la fila.
 */
function _mmHitEntry(idx, scroll = true) {
    const entry = MOTOR_MAP[idx];
    if (!entry) return;
    _mmSelectRow(idx, scroll);
    const note = mmSoundingNote(entry);
    if (!entry.muted && _mmAudioReady()) {
        MIDI.noteOff(_MM_AUDIO_CH, note, 0);
        MIDI.noteOn(_MM_AUDIO_CH, note, velEsp32ToGrid(_mmMidVel(entry)), 0);
        setTimeout(() => MIDI.noteOff(_MM_AUDIO_CH, note, 0), 250);
    }
    mmTestHit(entry);
    _mmHighlightKey(note, true);
    const tr = document.querySelectorAll('#motorMapPanelTbody tr')[idx];
    if (tr) {
        tr.classList.remove('mm-hit');
        void tr.offsetWidth;            // reiniciar la animación si ya estaba
        tr.classList.add('mm-hit');
    }
}

/** ▶ de la fila / click en el nombre de la nota. */
export function _mmRowHit(idx) {
    _mmHitEntry(idx, false);
}

/**
 * Edición de un campo numérico de la tabla: guarda (con historial), re-render
 * y, si "Golpe al editar" está marcado, golpe de prueba para oír el cambio.
 */
export function _mmPanelEdit(idx, field, value) {
    if (Number.isNaN(value)) { _renderMotorMapPanelRows(); return; }
    _mmEdit(idx, field, value);
    _mmPanelSelectedIdx = idx;
    _renderMotorMapPanelRows();
    if (document.getElementById('mmAutoTest')?.checked) _mmHitEntry(idx, false);
}

// Barrido: golpea los motores uno tras otro (comprobar cableado / PCA).
let _mmSweep = null;   // { order: [idx], pos, timer }

function _mmSweepOrder(scope) {
    let idxs = MOTOR_MAP.map((_, i) => i)
        .filter(i => !MOTOR_MAP[i].muted && MOTOR_MAP[i].motor < 99);
    if (scope === 'pca0' || scope === 'pca1') {
        const pca = scope === 'pca0' ? 0 : 1;
        idxs = idxs.filter(i => Math.floor(MOTOR_MAP[i].motor / 16) === pca);
    }
    // Por nota (de grave a agudo) o por número de motor (orden de cableado)
    const byNote = scope === 'notes';
    return idxs.sort((a, b) => byNote
        ? MOTOR_MAP[a].note - MOTOR_MAP[b].note
        : MOTOR_MAP[a].motor - MOTOR_MAP[b].motor);
}

function _mmSweepUI(running, text) {
    const btn = document.getElementById('mmSweepBtn');
    const st  = document.getElementById('mmSweepStatus');
    if (btn) {
        btn.textContent = running ? '■ Parar' : '▶ Probar todos';
        btn.classList.toggle('btn-active', running);
    }
    if (st) st.textContent = text || '';
}

export function mmSweepStop() {
    if (!_mmSweep) return;
    clearTimeout(_mmSweep.timer);
    _mmSweep = null;
    _mmSweepUI(false, '');
}

export function mmSweepToggle() {
    if (_mmSweep) { mmSweepStop(); return; }
    const scope = document.getElementById('mmSweepScope')?.value || 'motors';
    const msIn  = parseInt(document.getElementById('mmSweepMs')?.value, 10);
    // Nunca más rápido que un ciclo completo de golpe + retracción
    const minMs = HIT_MS + RETRACT_MS + 20;
    const ms    = Math.max(minMs, Math.min(5000, Number.isFinite(msIn) ? msIn : 400));
    const order = _mmSweepOrder(scope);
    if (order.length === 0) { _mmSweepUI(false, 'No hay motores en ese grupo'); return; }

    _mmSweep = { order, pos: 0, timer: null };
    const step = () => {
        if (!_mmSweep) return;
        if (!state.motorEscalaPanelOpen || _mmSweep.pos >= order.length) { mmSweepStop(); return; }
        const idx = order[_mmSweep.pos++];
        const m   = MOTOR_MAP[idx];
        _mmHitEntry(idx, true);
        _mmSweepUI(true, `${_mmSweep.pos}/${order.length} · ${_mmNoteName(mmSoundingNote(m))} · motor ${m.motor} (PCA${Math.floor(m.motor / 16)}/ch${m.motor % 16})`);
        _mmSweep.timer = setTimeout(step, ms);
    };
    step();
}

// Sección Escala plegable (se recuerda entre sesiones)
const _MM_ESCALA_KEY = 'aTambor_escalaCollapsed';

function _mmApplyEscalaCollapsed(collapsed) {
    const body  = document.getElementById('mmEscalaBody');
    const arrow = document.getElementById('mmEscalaArrow');
    if (body)  body.style.display = collapsed ? 'none' : '';
    if (arrow) arrow.textContent  = collapsed ? '▸' : '▾';
}

export function mmToggleEscala() {
    const collapsed = document.getElementById('mmEscalaBody')?.style.display !== 'none';
    _mmApplyEscalaCollapsed(collapsed);
    try { localStorage.setItem(_MM_ESCALA_KEY, collapsed ? '1' : '0'); } catch (_) {}
    _renderMiniKeyboard();
}

try { _mmApplyEscalaCollapsed(localStorage.getItem(_MM_ESCALA_KEY) === '1'); } catch (_) {}

// Handlers inline del HTML (index.html y filas de la tabla)
Object.assign(window, { _mmRowHit, _mmPanelEdit, mmSweepToggle, mmSweepStop, mmToggleEscala });

// `note` es la nota que suena (el teclado se dibuja con la escala aplicada)
function _mmFireNote(canvas, note) {
    canvas._lastPlayedNote = note;

    // 1. Sonido MIDI virtual (canal propio de las teclas)
    if (_mmAudioReady()) {
        MIDI.noteOff(_MM_AUDIO_CH, note, 0);   // cortar nota anterior si sigue sonando
        MIDI.noteOn(_MM_AUDIO_CH, note, 90, 0);
        setTimeout(() => MIDI.noteOff(_MM_AUDIO_CH, note, 0), 250);
    }

    // 2. Motor ESP32: el servo que toca esa nota con la escala actual
    const entry = motorForNote(note);
    mmTestHit(entry);   // respeta Mute y Vmín/Vmáx

    // 3. Seleccionar fila en la tabla
    const idx = entry ? MOTOR_MAP.indexOf(entry) : -1;
    if (idx >= 0) {
        _mmPanelSelectedIdx = idx;
        // Actualizar tabla sin re-renderizar el teclado (evita parpadeo durante glissando)
        document.querySelectorAll('#motorMapPanelTbody tr').forEach((tr, i) => {
            tr.classList.toggle('mm-selected', i === idx);
        });
    }
}

function _mmNoteFromMouseEvent(canvas, e) {
    const rect  = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const x     = (e.clientX - rect.left) * scaleX;
    const y     = (e.clientY - rect.top)  * (canvas.height / rect.height);

    const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

    // Primero comprobar teclas negras (están encima)
    for (let n = canvas._minNote; n <= canvas._maxNote; n++) {
        if (!BLACK_SEMITONES.has(n % 12)) continue;
        let prevWhite = n - 1;
        while (BLACK_SEMITONES.has(prevWhite % 12)) prevWhite--;
        const bx = canvas._whiteX[prevWhite];
        if (bx === undefined) continue;
        const kx = bx + canvas._keyW - Math.floor(canvas._blackW / 2);
        if (x >= kx && x < kx + canvas._blackW && y < canvas._blackH) {
            return n;
        }
    }

    // Luego teclas blancas
    for (const n of canvas._whiteNotes) {
        const kx = canvas._whiteX[n];
        if (x >= kx && x < kx + canvas._keyW) return n;
    }

    return null;
}

function _mmHighlightKey(note, on) {
    const canvas = document.getElementById('mmMiniKeyboard');
    if (!canvas || !canvas._whiteNotes) return;
    // Re-render completo es suficientemente rápido para este tamaño
    _renderMiniKeyboard();
    if (on) _mmPaintKey(canvas, note, false);
}

// Notas que suenan de las teclas del ordenador mantenidas (tecla → nota)
const _mmPressedNotes = new Map();

/**
 * Sombrea una tecla del mini teclado sobre lo ya dibujado.
 * pressed = tecla del ordenador mantenida: sombreado más fuerte y contorno.
 */
function _mmPaintKey(canvas, note, pressed) {
    const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);
    const ctx = canvas.getContext('2d');
    const col = _mmOctaveColor(note);
    let x, w, h;
    if (!BLACK_SEMITONES.has(note % 12)) {
        if (canvas._whiteX[note] === undefined) return;
        x = canvas._whiteX[note] + 1;
        w = canvas._keyW - 2;
        h = canvas._keyH;
    } else {
        let prevWhite = note - 1;
        while (BLACK_SEMITONES.has(prevWhite % 12)) prevWhite--;
        if (canvas._whiteX[prevWhite] === undefined) return;
        x = canvas._whiteX[prevWhite] + canvas._keyW - Math.floor(canvas._blackW / 2);
        w = canvas._blackW;
        h = canvas._blackH;
    }
    ctx.fillStyle = col.text + (pressed ? '77' : '55');
    ctx.fillRect(x, 0, w, h);
    if (pressed) {
        ctx.strokeStyle = col.text;
        ctx.lineWidth   = 3;
        ctx.strokeRect(x + 1.5, 1.5, w - 3, h - 3);
    }
}

// ============================================================
// Sistema de teclas — NoteOn/NoteOff por teclado físico
// ============================================================

// Mapa letra → índice en MOTOR_MAP (reconstruido al cambiar asignaciones)
let _mmKeyMap = new Map();

// Teclas actualmente pulsadas (para acordes y evitar repeat del SO)
const _mmActiveKeys = new Set();

// timestamp (performance.now) de cada keydown — para calcular duración real del golpe
const _mmKeyDownTime = new Map();

// timers de NoteOff pendientes por tecla — para cancelar si vuelve keydown antes
const _mmNoteOffTimers = new Map();

// Reconstruye el mapa letra→motor desde MOTOR_MAP
export function _mmRebuildKeyMap() {
    _mmKeyMap.clear();
    MOTOR_MAP.forEach((m, i) => {
        if (m.key && m.key.length === 1) _mmKeyMap.set(m.key.toLowerCase(), i);
    });
}

// ── Rango de fuerza por motor (escala ESP32 1-100) ────────────
// El rango [velMin, velMax] de cada motor es la autoridad sobre la fuerza del
// golpe. Si una entrada no tiene velMin/velMax (config antigua), cae al default.

/** Devuelve {min, max} efectivos de un motor, saneados al rango ESP32 1-100. */
export function _mmVelRange(entry) {
    let min = Number.isFinite(entry?.velMin) ? entry.velMin : VEL_MIN_DEFAULT;
    let max = Number.isFinite(entry?.velMax) ? entry.velMax : VEL_MAX_DEFAULT;
    min = Math.max(1, Math.min(100, min));
    max = Math.max(1, Math.min(100, max));
    if (min > max) [min, max] = [max, min];   // por si están invertidos
    return { min, max };
}

/** Punto medio del rango del motor (1-100). Golpe "normal" para click/Test/tecla. */
export function _mmMidVel(entry) {
    const { min, max } = _mmVelRange(entry);
    return Math.round((min + max) / 2);
}

/**
 * Golpe de prueba único de un motor (click en etiquetas, mini teclado, Test,
 * chips de Notas y de Acordes). ÚNICO punto que construye este comando, para
 * que todos respeten los mismos límites de seguridad:
 *   - Mute del motor → no golpea.
 *   - Motor no asignado (>= 99, igual que el secuenciador) → no golpea.
 *   - Fuerza = punto medio de [velMin, velMax] del motor (escala ESP32 1-100).
 *   - Ciclo completo HIT_MS + RETRACT_MS, volviendo a v 0.
 * @returns {boolean} true si se envió el golpe.
 */
export function mmTestHit(entry) {
    if (!entry || typeof entry.motor !== 'number' || entry.motor >= 99 || entry.muted) return false;
    const vel = _mmMidVel(entry);
    sendCommand(`e; m ${entry.motor}; o ${entry.homePwm}; t ${HIT_MS}; v ${vel}; t ${RETRACT_MS}; v 0; p;`);
    return true;
}

// ── Conversión de escalas grid ↔ ESP32 ───────────────────────
// El grid guarda la velocity en escala MIDI 0-127 (estándar, lo que usan export,
// heat, interpretación…). Los motores y el Motor Map razonan en escala ESP32
// 1-100. Estos helpers convierten SOLO para presentación al usuario, para que
// el panel de velocidad y el Ctrl+Click muestren la misma escala que VEL_*_DEFAULT.

/** Velocity de grid (0-127) → escala ESP32 (1-100) para mostrar. */
export function velGridToEsp32(vGrid) {
    return Math.round(Math.max(0, Math.min(127, vGrid)) / 127 * 100);
}

/** Escala ESP32 (1-100) introducida por el usuario → velocity de grid (0-127). */
export function velEsp32ToGrid(vEsp32) {
    return Math.round(Math.max(0, Math.min(100, vEsp32)) / 100 * 127);
}

/**
 * Techo de velocity en escala grid (0-127) para una nota del grid, según el
 * velMax del motor que REALMENTE la toca (aplicando transposeOffset, como el
 * sequencer). Si la nota no cae en ningún motor, usa VEL_MAX_DEFAULT. Es el
 * límite físico: ninguna edición de velocity debe superarlo o se fuerza el
 * solenoide. Convierte velMax de escala ESP32 (1-100) a grid (0-127).
 */
export function velMaxGridForNote(midiNote) {
    const cfg = motorForNote(midiNote);   // motor destino (respeta el offset)
    const { max } = _mmVelRange(cfg);     // _mmVelRange(null) → VEL_MAX_DEFAULT
    return Math.round(max / 100 * 127);
}

// Nota que está sonando por MIDI.js para cada servo pulsado con su tecla: el
// NoteOff suelta esa misma aunque la escala cambie con la tecla pulsada.
const _mmHeldSound = new Map();   // entry → nota MIDI

// Envía NoteOn: establece home, luego N motor vel (fuerza media del rango del motor).
// También suena por MIDI.js (nota con la escala aplicada, canal propio) con la
// misma fuerza, sostenida hasta el NoteOff.
function _mmNoteOn(entry) {
    if (entry.muted) return;
    const vel = _mmMidVel(entry);
    sendCommand(`m ${entry.motor}; o ${entry.homePwm}; N ${entry.motor} ${vel};`);
    if (_mmAudioReady()) {
        const prev = _mmHeldSound.get(entry);
        if (prev !== undefined) MIDI.noteOff(_MM_AUDIO_CH, prev, 0);   // repulsada antes del NoteOff
        const note = mmSoundingNote(entry);
        MIDI.noteOn(_MM_AUDIO_CH, note, velEsp32ToGrid(vel), 0);
        _mmHeldSound.set(entry, note);
    }
}

// Envía NoteOff: devuelve el motor a home y suelta la nota de MIDI.js
function _mmNoteOff(entry) {
    sendCommand(`F ${entry.motor};`);
    const note = _mmHeldSound.get(entry);
    if (note !== undefined) {
        if (MIDI.noteOff) MIDI.noteOff(_MM_AUDIO_CH, note, 0);
        _mmHeldSound.delete(entry);
    }
}

// Libera todos los motores activos — llamado al perder foco o cerrar panel
export function _mmReleaseAllNotes() {
    // Cancelar NoteOffs retrasados y disparar inmediatamente
    _mmNoteOffTimers.forEach((t, k) => {
        clearTimeout(t);
        const idx = _mmKeyMap.get(k);
        if (idx !== undefined) _mmNoteOff(MOTOR_MAP[idx]);
    });
    _mmNoteOffTimers.clear();
    _mmKeyDownTime.clear();
    if (_mmPressedNotes.size) { _mmPressedNotes.clear(); _renderMiniKeyboard(); }

    if (_mmActiveKeys.size === 0) return;
    _mmActiveKeys.forEach(k => {
        const idx = _mmKeyMap.get(k);
        if (idx !== undefined) _mmNoteOff(MOTOR_MAP[idx]);
    });
    _mmActiveKeys.clear();
}

// Inicia el modo escucha en una celda: la próxima tecla pulsada se asigna al motor i
// true mientras una celda Key espera la tecla a asignar (la navegación no actúa)
let _mmListening = false;

export function _mmListenForKey(i, cellEl) {
    _mmListening = true;
    cellEl.textContent = '…';
    cellEl.style.background = 'var(--c-accent-bg)';
    cellEl.style.outline    = '2px solid #4488ff';

    const handler = (e) => {
        e.preventDefault();
        e.stopPropagation();
        document.removeEventListener('keydown', handler, true);
        _mmListening = false;

        if (e.key === 'Escape') {
            // Borrar asignación
            if (MOTOR_MAP[i].key !== '') {
                historyPush();
                MOTOR_MAP[i].key = '';
            }
        } else if (e.key.length === 1) {
            const k = e.key.toLowerCase();
            if (MOTOR_MAP[i].key !== k) {
                historyPush();
                // Quitar la misma letra de cualquier motor que la tuviera
                MOTOR_MAP.forEach(m => { if (m.key === k) m.key = ''; });
                MOTOR_MAP[i].key = k;
            }
        }
        _mmSaveToStorage();
        _mmRebuildKeyMap();
        _renderMotorMapPanelRows();
        _renderMotorMapRows();
    };
    document.addEventListener('keydown', handler, true);
}

// ── Listeners globales de teclado ────────────────────────────
// Se registran una sola vez. Actúan solo cuando el panel Motor está visible.
(function _mmInitKeyListeners() {
    document.addEventListener('keydown', (e) => {
        // Solo activo con panel motor visible
        if (!state.motorEscalaPanelOpen) return;
        // Ignorar si el foco está en un campo editable
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        // Solo caracteres simples (letras, símbolos)
        if (e.key.length !== 1) return;
        // Ignorar combinaciones con Ctrl/Alt/Meta
        if (e.ctrlKey || e.altKey || e.metaKey) return;

        const k = e.key.toLowerCase();
        if (!_mmKeyMap.has(k)) return;
        if (_mmActiveKeys.has(k)) return;  // ya pulsada (repeat del SO)

        _mmActiveKeys.add(k);
        _mmKeyDownTime.set(k, performance.now());

        // Cancelar NoteOff pendiente si la tecla se repulsa antes de que expire
        if (_mmNoteOffTimers.has(k)) {
            clearTimeout(_mmNoteOffTimers.get(k));
            _mmNoteOffTimers.delete(k);
        }

        const idx   = _mmKeyMap.get(k);
        const entry = MOTOR_MAP[idx];
        _mmNoteOn(entry);

        // Resaltar la fila de la tabla y la tecla del piano dibujado
        _mmSelectRow(idx, true);
        _mmPressedNotes.set(k, mmSoundingNote(entry));
        _renderMiniKeyboard();

    }, false);

    document.addEventListener('keyup', (e) => {
        if (e.key.length !== 1) return;
        const k = e.key.toLowerCase();
        if (!_mmActiveKeys.has(k)) return;

        _mmActiveKeys.delete(k);
        if (_mmPressedNotes.delete(k)) _renderMiniKeyboard();
        if (!_mmKeyMap.has(k)) return;
        const idx   = _mmKeyMap.get(k);
        const entry = MOTOR_MAP[idx];

        // Garantizar duración mínima de golpe (HIT_MS + RETRACT_MS) aunque la
        // tecla se suelte antes — el servo necesita el ciclo completo para moverse.
        const minMs   = HIT_MS + RETRACT_MS;
        const elapsed = performance.now() - (_mmKeyDownTime.get(k) || 0);
        const delay   = Math.max(0, minMs - elapsed);

        _mmKeyDownTime.delete(k);

        if (delay <= 0) {
            _mmNoteOff(entry);
        } else {
            const t = setTimeout(() => {
                _mmNoteOffTimers.delete(k);
                _mmNoteOff(entry);
            }, delay);
            _mmNoteOffTimers.set(k, t);
        }
    }, false);

    // ── Safety: liberar todos los motores al perder el foco ──
    // Evita que un servo quede atascado si se cambia de ventana,
    // se cierra el panel o el navegador pierde el foco mientras
    // una tecla está pulsada.
    window.addEventListener('blur',             () => _mmReleaseAllNotes());
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) _mmReleaseAllNotes();
    });

    // ── Navegación de la tabla con el panel abierto ──
    //   ↑/↓     = fila anterior/siguiente + golpe (mantenida: solo mueve)
    //   Espacio = repetir golpe de la fila seleccionada
    //   Escape  = parar el barrido
    // En captura y con stopPropagation: con el panel abierto las flechas no
    // deben mover la selección del grid ni hacer scroll de la página.
    window.addEventListener('keydown', (e) => {
        if (!state.motorEscalaPanelOpen || _mmListening) return;
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
        if (e.ctrlKey || e.altKey || e.metaKey) return;

        if (e.key === 'Escape' && _mmSweep) {
            e.preventDefault(); e.stopPropagation();
            mmSweepStop();
            return;
        }

        const n = MOTOR_MAP.length;
        if (!n) return;
        const cur = _mmPanelSelectedIdx;
        let idx;
        if      (e.key === 'ArrowDown') idx = cur == null ? 0 : Math.min(n - 1, cur + 1);
        else if (e.key === 'ArrowUp')   idx = cur == null ? 0 : Math.max(0, cur - 1);
        else if (e.key === ' ')         idx = cur == null ? 0 : cur;
        else return;

        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) {
            // Tecla mantenida: no ametrallar el solenoide
            if (e.key !== ' ') _mmSelectRow(idx, true);
            return;
        }
        _mmHitEntry(idx, true);
    }, true);
})();

// Construir el mapa inicial al cargar
_mmRebuildKeyMap();
