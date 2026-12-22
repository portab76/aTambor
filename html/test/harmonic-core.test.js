// ============================================================
// harmonic-core.test.js — Tests de la lógica pura del análisis armónico
// (window.HarmonicCore), que es la que ejecuta el Web Worker.
//
// Mini-framework inline (sin dependencias externas). Requiere que runner.html
// haya cargado tonal.min.js y harmonic-core.js antes que los módulos.
// ============================================================

// ── Mini-framework ────────────────────────────────────────────
const results = { passed: 0, failed: 0, tests: [] };
function _record(name, ok, detail) { results.tests.push({ name, ok, detail }); if (ok) results.passed++; else results.failed++; }
function test(name, fn) { try { fn(); _record(name, true, ''); } catch (e) { _record(name, false, e.message); } }
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertEqual(a, b, msg) { if (a !== b) throw new Error(`${msg || 'assertEqual'} — esperado ${JSON.stringify(b)}, obtenido ${JSON.stringify(a)}`); }

const C = () => window.HarmonicCore;

/** Genera pares noteOn/noteOff para una secuencia de notas (cada una `dur` ticks). */
function notesToEvents(midiNotes, dur = 96) {
    const events = [];
    let tick = 0;
    for (const note of midiNotes) {
        events.push({ tick,            type: 'noteOn',  channel: 0, note, velocity: 100 });
        events.push({ tick: tick + dur, type: 'noteOff', channel: 0, note, velocity: 0 });
        tick += dur;
    }
    return events;
}

// ============================================================
// Suite
// ============================================================
export function runTests() {
    results.passed = 0; results.failed = 0; results.tests = [];

    test('HarmonicCore está disponible como global', () => {
        assert(typeof window.HarmonicCore === 'object', 'window.HarmonicCore no existe');
        assert(typeof window.HarmonicCore.analyzeChannelEvents === 'function', 'falta analyzeChannelEvents');
    });

    test('analyzeChannelEvents: null si no hay eventos', () => {
        assertEqual(C().analyzeChannelEvents([], 96, 0, 4), null, 'sin eventos → null');
    });

    test('analyzeChannelEvents: escala de C → key C major + segmentos', () => {
        // C D E F G A B C (negras); totalTicks = 8*96
        const events = notesToEvents([60, 62, 64, 65, 67, 69, 71, 72], 96);
        const r = C().analyzeChannelEvents(events, 96, 8 * 96, 4);
        assert(r, 'debería devolver análisis');
        assertEqual(r.key.tonic, 'C', 'tónica');
        assertEqual(r.key.mode, 'major', 'modo');
        assert(Array.isArray(r.segments) && r.segments.length > 0, 'segmentos');
        assert(Array.isArray(r.fusedSegments), 'fusedSegments es array');
        assert(Array.isArray(r.phraseSegments), 'phraseSegments es array');
    });

    test('analyzeChannelEvents: detecta acorde de C mayor en un segmento', () => {
        // C-E-G sonando juntos (mismo tick) durante 96 ticks
        const events = [
            { tick: 0,  type: 'noteOn',  channel: 0, note: 60, velocity: 100 },
            { tick: 0,  type: 'noteOn',  channel: 0, note: 64, velocity: 100 },
            { tick: 0,  type: 'noteOn',  channel: 0, note: 67, velocity: 100 },
            { tick: 96, type: 'noteOff', channel: 0, note: 60, velocity: 0 },
            { tick: 96, type: 'noteOff', channel: 0, note: 64, velocity: 0 },
            { tick: 96, type: 'noteOff', channel: 0, note: 67, velocity: 0 },
        ];
        const r = C().analyzeChannelEvents(events, 96, 96, 4);
        assert(r && r.segments.length > 0, 'sin segmentos');
        const withChord = r.segments.find(s => s.chord && s.chord.quality === 'major');
        assert(withChord, 'debería haber un acorde mayor (C) entre los segmentos');
        assert(/C/.test(withChord.chordDisplay), `chordDisplay debería contener C: "${withChord.chordDisplay}"`);
    });

    test('analyzeChannelEvents: dataset grande (1000+ eventos) no falla', () => {
        const scale = [60,62,64,65,67,69,71,72];
        const events = [];
        let tick = 0;
        for (let i = 0; i < 600; i++) {        // 1200 eventos
            const note = scale[i % scale.length];
            events.push({ tick, type:'noteOn', channel:0, note, velocity:90 });
            events.push({ tick: tick + 48, type:'noteOff', channel:0, note, velocity:0 });
            tick += 48;
        }
        const r = C().analyzeChannelEvents(events, 96, tick, 4);
        assert(r, 'debería analizar el dataset grande');
        assertEqual(events.length, 1200, 'sanity: 1200 eventos');
        assert(r.segments.length > 0, 'segmentos del dataset grande');
    });

    // findChord directo (la primitiva que usa Tonal dentro del worker)
    test('findChord([0,4,7]) → major; findChord([0,4,7,11]) → major7', () => {
        assertEqual(C().findChord([0, 4, 7]).quality, 'major', 'triada mayor');
        assertEqual(C().findChord([0, 4, 7, 11]).quality, 'major7', 'séptima mayor');
    });

    const C_MAJOR = { tonic: 'C', mode: 'major', rootClass: 0 };

    test('romanDegree: por semitonos, con alteración fuera de la escala', () => {
        const degree = (root, key = C_MAJOR) => C().romanDegree({ root, quality: 'major' }, key);
        assertEqual(degree(6), '#IV', 'Fa# en Do no es V');
        assertEqual(degree(3), 'bIII', 'Mib en Do');
        assertEqual(C().romanDegree({ root: 9, quality: 'minor' }, C_MAJOR), 'vi', 'menor en minúscula');
        assertEqual(degree(0, { tonic: 'A', mode: 'minor', rootClass: 9 }), 'III', 'Do en La menor');
        assertEqual(C().romanDegree({ root: null }, C_MAJOR), '?', 'sin fundamental');
    });

    /** Un arpegio por compás de 16 pasos (ppqn 96): cada acorde, nota a nota. */
    function arpeggios(chords) {
        const events = [];
        chords.forEach((notes, bar) => {
            for (let i = 0; i < 4; i++) {
                const tick = bar * 384 + i * 96;
                const note = notes[i % notes.length];
                events.push({ tick,            type: 'noteOn',  channel: 0, note, velocity: 90 });
                events.push({ tick: tick + 96, type: 'noteOff', channel: 0, note, velocity: 0 });
            }
        });
        return events;
    }

    test('analyzeChannelEvents: reconoce un acorde tocado en arpegio', () => {
        const G7 = [55, 59, 62, 65], Cmaj = [60, 64, 67, 72];
        const list = [Cmaj, Cmaj, Cmaj, G7, Cmaj, Cmaj, G7, Cmaj];
        const r = C().analyzeChannelEvents(arpeggios(list), 96, list.length * 384, 16);
        const types = r.phraseSegments.map(p => p.cadenceType);
        assert(types.includes('auténtica'), `sin auténtica: ${types.join(', ')}`);
        assert(r.phraseSegments.every(p => !p.chords.includes('?')), 'acordes sin reconocer');
    });

    test('analyzeChannelEvents: usa los pasos por compás de la pieza', () => {
        const list = new Array(8).fill([60, 64, 67, 72]);
        const r = C().analyzeChannelEvents(arpeggios(list), 96, list.length * 384, 4, 8);
        const measures = r.phraseSegments.reduce((n, p) => n + p.chords.length, 0);
        assertEqual(measures, 16, 'dos compases de 2/4 por cada uno de 4/4');
    });

    test('analyzeChannelEvents: corta donde vuelve un bloque repetido', () => {
        // AAAA BBBB AAAA, sin cadencias: A = C-E-G-C, B = E-G#-B y notas de otra zona
        const A = [60, 64, 67, 72], B = [61, 66, 70, 73];
        const list = [A, A, A, A, A, A, A, A, B, B, B, B, B, B, B, B, A, A, A, A, A, A, A, A];
        const r = C().analyzeChannelEvents(arpeggios(list), 96, list.length * 384, 16);
        const cuts = r.phraseSegments.map(p => p.endStep / 16);
        assert(cuts.includes(8) && cuts.includes(16), `cortes: ${cuts.join(', ')}`);
    });

    test('analyzeChannelEvents: una nota sostenida más allá de la última que empieza', () => {
        const events = [...arpeggios([[60, 64, 67, 72], [60, 64, 67, 72]]),
            { tick: 0,    type: 'noteOn',  channel: 0, note: 48, velocity: 90 },
            { tick: 1536, type: 'noteOff', channel: 0, note: 48, velocity: 0 }];
        events.sort((a, b) => a.tick - b.tick);
        const r = C().analyzeChannelEvents(events, 96, 1536, 16);
        assert(r.phraseSegments.length > 0, 'sin frases');
    });

    test('analyzeChannelEvents: una frase sin cierre lleva cadencia vacía', () => {
        const A = [60, 64, 67, 72], B = [61, 66, 70, 73];
        const list = [A, A, A, A, A, A, A, A, B, B, B, B, B, B, B, B];
        const r = C().analyzeChannelEvents(arpeggios(list), 96, list.length * 384, 16);
        assertEqual(r.phraseSegments[0].cadenceType, '', 'primera frase');
        assertEqual(r.phraseSegments[r.phraseSegments.length - 1].cadenceType, 'final', 'última frase');
    });

    test('analyzeChannelEvents: un cambio de tonalidad largo cambia los grados', () => {
        const Cmaj = [60, 64, 67, 72], F = [53, 57, 60, 65], G = [55, 59, 62, 67], D = [50, 54, 57, 62], A = [57, 61, 64, 69];
        const inC = new Array(6).fill([Cmaj, F, G, Cmaj]).flat();
        const inD = new Array(6).fill([D, G, A, D]).flat();
        const r = C().analyzeChannelEvents(arpeggios([...inC, ...inD]), 96, 48 * 384, 16);
        const keys = new Set(r.phraseSegments.map(p => `${p.key.tonic} ${p.key.mode}`));
        assert(keys.size >= 2, `una sola tonalidad: ${[...keys].join(', ')}`);
    });

    return results;
}
