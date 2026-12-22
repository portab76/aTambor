// ============================================================
// mml-parser.js — Convierte texto MML estándar al formato
// rawEvents de midiGrid (tick, type, channel, note, velocity)
// ============================================================
//
// Formato MML soportado:
//   MML@pista1,pista2,...   prefijo opcional, pistas separadas por coma
//   t<num>   tempo
//   v<num>   velocidad (0-127)
//   o<num>   octava (0-9)
//   l<num>[.] duración por defecto
//   >  octava arriba    <  octava abajo
//   [a-g][+#-][dur][.]   nota con sostenido/bemol, duración, puntillo
//   r[dur][.]             silencio
//   &[nota]               ligadura: extiende la duración de la nota anterior
//
// Conversión de duración con PPQN = 96 (negra = 96 ticks):
//   1  → 384 ticks  (redonda)
//   2  → 192 ticks  (blanca)
//   4  →  96 ticks  (negra)
//   8  →  48 ticks  (corchea)
//   16 →  24 ticks  (semicorchea)
//   32 →  12 ticks  (fusa)
//   Puntillo: × 1.5
//
// Cada pista MML → canal MIDI independiente (0, 1, 2…).
// El MML se añade a la biblioteca MIDI y el usuario elige la pista en su panel.
// ============================================================

const MML_PPQN = 96;

// ── Callbacks de UI ───────────────────────────────────────────────────────────
// mml-parser no toca el estado, el DOM ni construye el grid: dispara
// onLoaded(result, text) / onError(msg). El entry point (midiGrid.js) añade el
// MML a la biblioteca MIDI.
export const mmlCallbacks = {
    onLoaded: null,   // (result, text: string, name: string) => void
    onError:  null,   // (msg: string) => void
};

const MML_SEMI = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

// ---- Duración MML → ticks --------------------------------
function mmlDurToTicks(dur, dotted) {
    const ticks = Math.round((4 / (dur || 4)) * MML_PPQN);
    return dotted ? Math.round(ticks * 1.5) : ticks;
}

// ---- Parser de una pista MML → eventos noteOn/noteOff ----
// Devuelve { events[], tempo, tempoChanges[], totalTicks }
// Función pura (sin DOM ni estado global): exportada para testing.
export function parseMMLTrackToEvents(src, channel) {
    const events = [];
    let i = 0;
    let tick = 0;
    let octave = 4, defaultDur = 4, defaultDot = false;
    let vel = 100, tempo = 120;
    const tempoChanges = [];

    // tieMap: midiNote → índice del evento noteOff en events[]
    // Permite extender la duración cuando aparece una ligadura (&)
    const tieMap = {};

    const readInt = () => {
        let s = '';
        while (i < src.length && /\d/.test(src[i])) s += src[i++];
        return s ? parseInt(s) : null;
    };

    while (i < src.length) {
        const ch = src[i].toLowerCase();

        if (/\s/.test(ch)) { i++; continue; }

        // Tempo: t<num>
        if (ch === 't') {
            i++;
            const v = readInt();
            if (v !== null) {
                tempo = v;
                tempoChanges.push({ tick, bpm: v });
            }
            continue;
        }

        // Volumen: v<num>  (0-127)
        if (ch === 'v') {
            i++;
            const v = readInt();
            if (v !== null) vel = Math.min(127, Math.max(1, v));
            continue;
        }

        // Octava: o<num>
        if (ch === 'o') {
            i++;
            const v = readInt();
            if (v !== null) octave = Math.max(0, Math.min(9, v));
            continue;
        }

        // Duración por defecto: l<num>[.]
        if (ch === 'l') {
            i++;
            const v = readInt();
            if (v !== null) defaultDur = v;
            defaultDot = (i < src.length && src[i] === '.') ? (i++, true) : false;
            continue;
        }

        // Octava arriba / abajo
        if (ch === '>') { octave = Math.min(9, octave + 1); i++; continue; }
        if (ch === '<') { octave = Math.max(0, octave - 1); i++; continue; }

        // Silencio: r[dur][.]
        if (ch === 'r') {
            i++;
            const durN   = readInt();
            const dot    = (i < src.length && src[i] === '.') ? (i++, true) : false;
            const dur    = durN !== null ? durN : defaultDur;
            const useDot = dot || (durN === null && defaultDot);
            tick += mmlDurToTicks(dur, useDot);
            continue;
        }

        // Ligadura: &<nota>
        // Extiende la duración del último noteOff de la misma nota
        if (ch === '&') {
            i++;
            const nc = i < src.length ? src[i].toLowerCase() : '';
            if (!MML_SEMI.hasOwnProperty(nc)) continue; // & sin nota a continuación
            i++;
            let semi = MML_SEMI[nc];
            if (i < src.length && (src[i] === '+' || src[i] === '#')) { semi++; i++; }
            else if (i < src.length && src[i] === '-') { semi--; i++; }
            const durN   = readInt();
            const dot    = (i < src.length && src[i] === '.') ? (i++, true) : false;
            const dur    = durN !== null ? durN : defaultDur;
            const useDot = dot || (durN === null && defaultDot);
            const addTk  = mmlDurToTicks(dur, useDot);
            const midi   = Math.max(0, Math.min(127, (octave + 1) * 12 + ((semi % 12 + 12) % 12)));
            // Retrasar el noteOff pendiente de esta nota
            if (tieMap[midi] !== undefined) {
                events[tieMap[midi]].tick += addTk;
            }
            tick += addTk;
            continue;
        }

        // Nota: [a-g][+#-][dur][.]
        if (MML_SEMI.hasOwnProperty(ch)) {
            i++;
            let semi = MML_SEMI[ch];
            if (i < src.length && (src[i] === '+' || src[i] === '#')) { semi++; i++; }
            else if (i < src.length && src[i] === '-') { semi--; i++; }

            const durN   = readInt();
            const dot    = (i < src.length && src[i] === '.') ? (i++, true) : false;
            const dur    = durN !== null ? durN : defaultDur;
            const useDot = dot || (durN === null && defaultDot);
            const durTk  = mmlDurToTicks(dur, useDot);
            const midi   = Math.max(0, Math.min(127, (octave + 1) * 12 + ((semi % 12 + 12) % 12)));

            events.push({ tick, type: 'noteOn',  channel, note: midi, velocity: vel });
            tieMap[midi] = events.length; // índice del noteOff que añadimos a continuación
            events.push({ tick: tick + durTk, type: 'noteOff', channel, note: midi, velocity: 0 });
            tick += durTk;
            continue;
        }

        i++; // carácter desconocido → ignorar
    }

    return { events, tempo, tempoChanges, totalTicks: tick };
}

/**
 * Parsea texto MML. FUNCIÓN PURA: no toca el estado ni el DOM (la usa la
 * biblioteca MIDI). Cada pista va a su propio canal (0, 1, 2…). Devuelve la
 * misma forma que parseMIDI() para que la biblioteca trate ambos igual.
 *
 * @returns {Object} { ppqn, rawEvents, tempoMap, totalTicks, instrumentNames, timeSig,
 *                     trackCount, channelsWithNotes, bpm, noteCounts }  ó  { error }
 */
export function parseMMLText(text) {
    let raw = (text || '').trim();
    if (raw.toUpperCase().startsWith('MML@')) raw = raw.slice(4);

    const trackTexts = raw.split(',').map(t => t.trim()).filter(t => t.length > 0);
    if (trackTexts.length === 0) return { error: 'MML vacío o sin pistas válidas.' };

    // Parsear cada pista en su propio canal (0, 1, 2…)
    const parsed = trackTexts.map((t, idx) => parseMMLTrackToEvents(t, idx));

    // Todos los eventos mezclados, en orden temporal
    const rawEvents = parsed.flatMap(p => p.events);
    rawEvents.sort((a, b) => a.tick - b.tick || a.type.localeCompare(b.type));

    // tempoMap: arrancar en BPM de la primera pista, luego cambios ordenados
    const allChanges = parsed.flatMap(p => p.tempoChanges).sort((a, b) => a.tick - b.tick);
    const tempoMap = [{ tick: 0, bpm: parsed[0]?.tempo || 120 }];
    for (const tc of allChanges) {
        if (tc.tick === 0) { tempoMap[0].bpm = tc.bpm; continue; }
        if (tempoMap.at(-1).tick !== tc.tick) tempoMap.push({ tick: tc.tick, bpm: tc.bpm });
    }

    // Nombres de pista
    const instrumentNames = parsed.map((_, i) => `MML Pista ${i + 1}`);
    for (let i = parsed.length; i < 16; i++) instrumentNames[i] = `Canal ${i + 1}`;

    const noteCounts = parsed.map(p => p.events.filter(e => e.type === 'noteOn').length);

    return {
        ppqn:              MML_PPQN,
        rawEvents,
        tempoMap,
        totalTicks:        Math.max(...parsed.map(p => p.totalTicks), 0),  // pista más larga
        instrumentNames,
        timeSig:           { numerator: 4, denominator: 4, stepsPerMeasure: 16, stepsPerBeat: 4 },  // MML no lleva compás
        trackCount:        parsed.length,
        channelsWithNotes: noteCounts.map((n, i) => n > 0 ? i : -1).filter(i => i >= 0),
        bpm:               tempoMap[0]?.bpm || 120,
        noteCounts,
    };
}

/**
 * Parsea texto MML y entrega el resultado al entry point vía
 * mmlCallbacks.onLoaded(result, text, name), que lo añade a la biblioteca MIDI.
 * NO toca el estado ni el DOM. Si el MML no es válido, dispara onError.
 *
 * @param {string} text
 * @param {string} [name] nombre con el que aparece en la biblioteca
 * @returns {Object|null} resultado de parseMMLText  ó  null
 */
export function loadMMLText(text, name = 'MML') {
    const result = parseMMLText(text);
    if (result.error) {
        mmlCallbacks.onError?.(result.error);
        return null;
    }
    mmlCallbacks.onLoaded?.(result, text, name);
    return result;
}

// ============================================================
// Modal de importación MML para midiGrid
// ============================================================

export function closeMMLImportModal() {
    const m = document.getElementById('mmlImportModalGrid');
    if (m) m.remove();
}

export function openMMLImportModal() {
    closeMMLImportModal();

    // --- Overlay ---
    const ov = document.createElement('div');
    ov.id = 'mmlImportModalGrid';
    ov.style.cssText = [
        'position:fixed', 'inset:0', 'background:rgba(0,0,0,.86)',
        'display:flex', 'align-items:center', 'justify-content:center',
        'z-index:99999', 'overflow:auto', 'padding:16px'
    ].join(';');
    ov.onclick = e => { if (e.target === ov) closeMMLImportModal(); };

    // --- Caja interior ---
    const box = document.createElement('div');
    box.style.cssText = [
        'background:var(--c-panel)', 'border:1px solid var(--c-border3)', 'border-radius:10px',
        'padding:20px', 'width:min(660px,100%)',
        'font-family:"Segoe UI",Tahoma,monospace', 'color:var(--c-text2)',
        'box-shadow:0 0 40px rgba(90,90,170,.35)',
        'display:flex', 'flex-direction:column', 'gap:12px',
        'max-height:90vh', 'overflow-y:auto'
    ].join(';');

    // Cabecera
    const hdr = document.createElement('div');
    hdr.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
    hdr.innerHTML = `
        <span style="color:var(--c-accent);font-weight:bold;font-size:14px;letter-spacing:2px;">
            🎼 IMPORTAR MML ESTÁNDAR
        </span>
        <button onclick="closeMMLImportModal()"
                style="background:transparent;border:1px solid var(--c-border);color:var(--c-text3);
                       border-radius:4px;padding:2px 8px;cursor:pointer;font-size:14px;">✕</button>`;
    box.appendChild(hdr);

    // Panel informativo
    const info = document.createElement('div');
    info.style.cssText = [
        'background:var(--c-deep)', 'border:1px solid var(--c-border2)', 'border-radius:6px',
        'padding:9px 12px', 'font-size:10px', 'color:var(--c-text3)', 'line-height:1.8'
    ].join(';');
    info.innerHTML = `
        <strong style="color:var(--c-accent);">Comandos soportados</strong><br>
        <code>t120</code> tempo &nbsp;·&nbsp;
        <code>v100</code> volumen &nbsp;·&nbsp;
        <code>o5</code> octava &nbsp;·&nbsp;
        <code>l8</code> duración base &nbsp;·&nbsp;
        <code>&lt; &gt;</code> octava ↑↓ &nbsp;·&nbsp;
        <code>&amp;</code> ligadura<br>
        Notas: <code>c d e f g a b</code>
        &nbsp;·&nbsp; <code>+</code> / <code>-</code> sostenido/bemol
        &nbsp;·&nbsp; <code>r</code> silencio
        &nbsp;·&nbsp; <code>.</code> puntillo<br>
        Múltiples pistas separadas por <code>,</code> — cada pista aparece como un canal
        independiente en el selector.`;
    box.appendChild(info);

    // Textarea
    const ta = document.createElement('textarea');
    ta.id = 'mmlGridInputText';
    ta.placeholder =
        'Pega aquí tu partitura MML, por ejemplo:\n' +
        'MML@l4o4t120cdefgab>c,l4o3t120e4e4e4';
    ta.style.cssText = [
        'width:100%', 'min-height:130px', 'background:var(--c-input)', 'color:var(--c-text)',
        'border:1px solid var(--c-border3)', 'border-radius:4px', 'padding:8px',
        'font-size:11px', 'font-family:"Courier New",monospace',
        'resize:vertical', 'box-sizing:border-box', 'line-height:1.5'
    ].join(';');
    ta.oninput = _mmlGridUpdatePreview;
    box.appendChild(ta);

    // Panel de preview
    const pre = document.createElement('div');
    pre.id = 'mmlGridPreview';
    pre.style.cssText = [
        'background:var(--c-input)', 'border:1px solid var(--c-border2)', 'border-radius:5px',
        'padding:10px', 'font-size:11px', 'color:var(--c-text3)', 'line-height:1.7',
        'min-height:56px', 'white-space:pre-wrap', 'word-break:break-all',
        'max-height:140px', 'overflow-y:auto', 'font-family:"Courier New",monospace'
    ].join(';');
    pre.textContent = '(pega un MML para ver el resumen)';
    box.appendChild(pre);

    // Input de archivo oculto (.mml / .txt)
    let fileName = '';   // nombre para la biblioteca si el MML viene de un archivo
    const fileIn = document.createElement('input');
    fileIn.type    = 'file';
    fileIn.accept  = '.mml,.txt';
    fileIn.style.display = 'none';
    fileIn.onchange = e => {
        const f = e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = ev => {
            ta.value = ev.target.result;
            fileName = f.name;
            _mmlGridUpdatePreview();
        };
        reader.readAsText(f, 'utf-8');
        fileIn.value = '';
    };
    box.appendChild(fileIn);

    // Footer
    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:2px;';

    const mkBtn = (label, color, fn) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.style.cssText = [
            `border:1px solid ${color}`, `color:${color}`, 'border-radius:5px',
            'padding:7px 15px', 'cursor:pointer', 'background:transparent',
            'font-size:12px', 'font-family:inherit', 'transition:background .1s'
        ].join(';');
        b.onmouseover = () => { b.style.background = color; b.style.color = 'var(--c-panel)'; };
        b.onmouseout  = () => { b.style.background = 'transparent'; b.style.color = color; };
        b.onclick = fn;
        return b;
    };

    const openFileBtn = mkBtn('📂 Abrir .mml / .txt', 'var(--c-oct6)', () => fileIn.click());
    openFileBtn.style.marginRight = 'auto';
    footer.appendChild(openFileBtn);
    footer.appendChild(mkBtn('➕ Añadir a la biblioteca', 'var(--c-accent)', () => {
        const text = (document.getElementById('mmlGridInputText') || {}).value || '';
        if (!text.trim()) return;   // nada que cargar
        loadMMLText(text, fileName || `MML pegado ${new Date().toLocaleString('es-ES')}`);
        closeMMLImportModal();
    }));
    footer.appendChild(mkBtn('✕ Cerrar', 'var(--c-text3)', closeMMLImportModal));
    box.appendChild(footer);

    ov.appendChild(box);
    document.body.appendChild(ov);
    ta.focus();
}

// ---- Preview en tiempo real --------------------------------
function _mmlGridUpdatePreview() {
    const ta  = document.getElementById('mmlGridInputText');
    const pre = document.getElementById('mmlGridPreview');
    if (!ta || !pre) return;
    const text = ta.value.trim();
    if (!text) { pre.textContent = '(pega un MML para ver el resumen)'; return; }

    try {
        let raw = text;
        if (raw.toUpperCase().startsWith('MML@')) raw = raw.slice(4);
        const tracks = raw.split(',').map(t => t.trim()).filter(t => t.length > 0);
        if (!tracks.length) { pre.textContent = 'Sin pistas detectadas.'; return; }

        const NM = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
        let out = `Pistas: ${tracks.length}\n\n`;
        for (let idx = 0; idx < tracks.length; idx++) {
            const { events, tempo, totalTicks: tt } = parseMMLTrackToEvents(tracks[idx], idx);
            const notes    = events.filter(e => e.type === 'noteOn');
            const measures = Math.ceil(tt / (MML_PPQN * 4)) || 0;
            const first8   = notes.slice(0, 8)
                .map(e => NM[e.note % 12] + (Math.floor(e.note / 12) - 1))
                .join(' ');
            out += `Pista ${idx + 1}:  ${notes.length} notas · ${measures} compás(es) · BPM ${tempo}\n`;
            if (first8) out += `  → ${first8}${notes.length > 8 ? ' …' : ''}\n`;
        }
        pre.textContent = out;
    } catch (e) {
        pre.textContent = 'Error al parsear: ' + e.message;
    }
}
