// ============================================================
// harmonic-core.js — Lógica PURA de análisis armónico (sin estado, sin DOM)
//
// Diseñado para ejecutarse en DOS contextos sin duplicar el algoritmo:
//   1. Hilo principal: se carga como <script> clásico tras tonal.min.js
//      y expone window.HarmonicCore. harmonic.js lo consume como global.
//   2. Web Worker (clásico): se carga con
//      importScripts('tonal.min.js', 'harmonic-core.js') y expone self.HarmonicCore.
//
// Todas las funciones reciben sus dependencias como parámetros (ppqn,
// totalTicks, fusionStepsPerUnit, channelEvents…) en lugar de leer `state`.
// `Tonal` se referencia como global (presente en ambos contextos).
// ============================================================

(function (root) {
    'use strict';

    // ---- SEGMENTACIÓN TEMPORAL ----

    function getAllChangeTicks(channelEvents, totalTicks) {
        const ticksSet = new Set([0, totalTicks]);
        for (const ev of channelEvents) ticksSet.add(ev.tick);
        return Array.from(ticksSet).sort((a, b) => a - b);
    }

    function buildSegments(changeTicks, channelEvents) {
        const eventsByTick = new Map();
        for (const ev of channelEvents) {
            if (!eventsByTick.has(ev.tick)) eventsByTick.set(ev.tick, []);
            eventsByTick.get(ev.tick).push(ev);
        }

        const activeNotes = new Map();
        const segments = [];

        for (let i = 0; i < changeTicks.length - 1; i++) {
            const startTick = changeTicks[i];
            const endTick   = changeTicks[i + 1];

            if (eventsByTick.has(startTick)) {
                for (const ev of eventsByTick.get(startTick)) {
                    if (ev.type === 'noteOn' && ev.velocity > 0) {
                        activeNotes.set(ev.note, { tickOn: ev.tick, velocity: ev.velocity });
                    } else if (ev.type === 'noteOff' || (ev.type === 'noteOn' && ev.velocity === 0)) {
                        activeNotes.delete(ev.note);
                    }
                }
            }

            segments.push({
                startTick,
                endTick,
                activeNotes: Array.from(activeNotes.keys()).sort((a, b) => a - b),
                notesDetail: new Map(activeNotes)
            });
        }
        return segments;
    }

    function mergeSegments(segments) {
        if (segments.length === 0) return [];
        const merged = [];
        let current = { ...segments[0] };

        for (let i = 1; i < segments.length; i++) {
            const seg = segments[i];
            const sameNotes = current.activeNotes.length === seg.activeNotes.length &&
                current.activeNotes.every((v, idx) => v === seg.activeNotes[idx]);
            if (sameNotes) {
                current.endTick = seg.endTick;
            } else {
                merged.push(current);
                current = { ...seg };
            }
        }
        merged.push(current);
        return merged;
    }

    function roundSegmentsToSteps(segments, tps) {
        return segments.map(seg => {
            let startStep = Math.floor(seg.startTick / tps);
            let endStep   = Math.floor(seg.endTick   / tps);
            if (startStep === endStep) endStep = startStep + 1;
            return { startStep, endStep, activeNotes: seg.activeNotes, notesDetail: seg.notesDetail };
        });
    }

    /** Segmentos armónicos (en pasos) a partir de los eventos de un canal. */
    function getHarmonicSegments(channelEvents, ppqn, totalTicks) {
        if (channelEvents.length === 0) return [];
        const changeTicks = getAllChangeTicks(channelEvents, totalTicks);
        let   segments    = buildSegments(changeTicks, channelEvents);
        segments          = mergeSegments(segments);
        return roundSegmentsToSteps(segments, ppqn / 4);
    }

    // ---- DETECCIÓN DE TONALIDAD (Krumhansl-Kessler) ----

    const KRUH_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    const KRUH_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

    function _buildNoteDurationProfile(channelEvents, totalTicks) {
        const pending = new Map();
        const durations = new Map();

        for (const ev of channelEvents) {
            if (ev.type === 'noteOn' && ev.velocity > 0) {
                pending.set(ev.note, ev.tick);
            } else if (ev.type === 'noteOff' || (ev.type === 'noteOn' && ev.velocity === 0)) {
                if (pending.has(ev.note)) {
                    const dur = ev.tick - pending.get(ev.note);
                    if (dur > 0) durations.set(ev.note, (durations.get(ev.note) || 0) + dur);
                    pending.delete(ev.note);
                }
            }
        }
        for (const [note, tickOn] of pending) {
            const dur = totalTicks - tickOn;
            if (dur > 0) durations.set(note, (durations.get(note) || 0) + dur);
        }

        const profile = new Array(12).fill(0);
        for (const [note, dur] of durations) profile[note % 12] += dur;
        return profile;
    }

    function _pearsonCorrelation(a, b) {
        const n = 12;
        let sA = 0, sB = 0, sA2 = 0, sB2 = 0, sAB = 0;
        for (let i = 0; i < n; i++) {
            sA += a[i]; sB += b[i];
            sA2 += a[i] * a[i]; sB2 += b[i] * b[i];
            sAB += a[i] * b[i];
        }
        const denom = Math.sqrt((sA2 - sA * sA / n) * (sB2 - sB * sB / n));
        return denom === 0 ? 0 : (sAB - sA * sB / n) / denom;
    }

    /** Correlación de un perfil de 12 clases con la tonalidad (tónica, modo). */
    function _keyFit(profile, tonic, mode) {
        const base = mode === "major" ? KRUH_MAJOR : KRUH_MINOR;
        const t    = (12 - tonic) % 12;
        return _pearsonCorrelation(profile, [...base.slice(t), ...base.slice(0, t)]);
    }

    function _bestKey(profile) {
        let bestCorr = -Infinity, bestTonic = 0, bestMode = "major";

        for (let t = 0; t < 12; t++) {
            for (const mode of ["major", "minor"]) {
                const corr = _keyFit(profile, t, mode);
                if (corr > bestCorr) { bestCorr = corr; bestTonic = t; bestMode = mode; }
            }
        }

        const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
        return { tonic: NOTE_NAMES[bestTonic], mode: bestMode, rootClass: bestTonic, correlation: bestCorr };
    }

    function detectKey(channelEvents, totalTicks) {
        return _bestKey(_buildNoteDurationProfile(channelEvents, totalTicks));
    }

    // ---- RECONOCIMIENTO DE ACORDES (Tonal.js) ----

    const _NOTE_NAMES_H = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];

    function _mapTonalQuality(type) {
        if (!type) return 'unknown';
        const t = type.toLowerCase();
        if (t === 'major seventh' || t === 'major/major seventh') return 'major7';
        if (t === 'minor seventh')    return 'minor7';
        if (t === 'dominant seventh') return 'dominant7';
        if (t === 'diminished')       return 'diminished';
        if (t === 'diminished seventh') return 'diminished';
        if (t === 'augmented')        return 'augmented';
        if (t === 'major sixth')      return 'major6';
        if (t === 'minor sixth')      return 'minor6';
        if (t === 'suspended fourth') return 'sus4';
        if (t === 'suspended second') return 'sus2';
        if (t === 'minor')            return 'minor';
        if (t === 'major')            return 'major';
        return 'unknown';
    }

    function findChord(noteClasses, bassNote) {
        if (bassNote === undefined) bassNote = null;
        if (noteClasses.length === 0) return { name: "—", root: null, quality: "none", tensions: [] };

        let names = noteClasses.map(c => _NOTE_NAMES_H[c]);
        if (bassNote !== null) {
            const bassName = _NOTE_NAMES_H[bassNote % 12];
            names = [bassName, ...names.filter(n => n !== bassName)];
        }

        const detected = Tonal.Chord.detect(names);
        if (!detected || detected.length === 0) {
            // Sin acorde reconocido no hay fundamental: root null, no una nota cualquiera.
            return { name: "?", root: null, quality: "unknown", tensions: [] };
        }

        const best = detected.find(c => !c.includes('/')) || detected[0];
        const info  = Tonal.Chord.get(best);
        const root  = _NOTE_NAMES_H.indexOf(info.tonic);

        return {
            name:     best,
            root:     root === -1 ? noteClasses[0] : root,
            quality:  _mapTonalQuality(info.type),
            tensions: []
        };
    }

    function _noteClassesFromNotes(notes) {
        return [...new Set(notes.map(n => n % 12))].sort((a, b) => a - b);
    }

    // Función armónica por distancia en SEMITONOS de la fundamental a la tónica
    // (no por índice de grado). En menor: VI y III sobre la escala natural; VII
    // a 10 (subtónica, natural) o a 11 (sensible, armónica).
    const _FUNC_MAJOR = { 0:"Tónica", 2:"Subdominante (II)", 4:"Tónica (III)", 5:"Subdominante (IV)",
                          7:"Dominante (V)", 9:"Tónica (VI)", 11:"Sensible (VII)" };
    const _FUNC_MINOR = { 0:"Tónica", 2:"Subdominante (II°)", 3:"Dominante rel. (III)", 5:"Subdominante (IV)",
                          7:"Dominante (V)", 8:"Tónica rel. (VI)", 10:"Subtónica (VII)", 11:"Sensible (VII)" };

    function getChordFunction(chord, key) {
        if (chord.root === null) return "";
        const semis = (chord.root - key.rootClass + 12) % 12;
        const map = key.mode === "major" ? _FUNC_MAJOR : _FUNC_MINOR;
        return map[semis] || "Cromatismo";
    }

    // Grado por distancia en semitonos a la tónica, con alteración si cae fuera de
    // la escala: en menor, III, VI y VII son los de la escala natural.
    const _ROMAN_MAJOR = ['I','bII','II','bIII','III','IV','#IV','V','bVI','VI','bVII','VII'];
    const _ROMAN_MINOR = ['I','bII','II','III','#III','IV','#IV','V','VI','#VI','VII','#VII'];

    /** Grado romano de un acorde: minúsculas si es menor, '?' sin fundamental. */
    function romanDegree(chord, key) {
        if (!chord || chord.root === null || !key) return '?';
        const semis = (chord.root - key.rootClass + 12) % 12;
        const base  = (key.mode === 'major' ? _ROMAN_MAJOR : _ROMAN_MINOR)[semis];
        return ['minor','minor7','diminished'].includes(chord.quality) ? base.toLowerCase() : base;
    }

    function detectInversion(notesMIDI, rootClass) {
        if (notesMIDI.length === 0 || rootClass === null) return "";
        const bass = notesMIDI[0] % 12;
        if (bass === rootClass)              return "";
        if (bass === (rootClass + 4)  % 12) return " (1ª inv.)";
        if (bass === (rootClass + 7)  % 12) return " (2ª inv.)";
        return "";
    }

    function analyzeChordsOnSegments(segments, key) {
        return segments.map(seg => {
            if (seg.activeNotes.length === 0) {
                return { ...seg, chord: { name: "—", root: null, quality: "none" }, chordFunction: "", inversion: "", chordDisplay: "—" };
            }
            const noteClasses = _noteClassesFromNotes(seg.activeNotes);
            const chord       = findChord(noteClasses, seg.activeNotes[0]);
            const chordFunction = getChordFunction(chord, key);
            const inversion   = detectInversion(seg.activeNotes, chord.root);
            return { ...seg, chord, chordFunction, inversion, chordDisplay: chord.name + inversion };
        });
    }

    /**
     * El acorde de un bloque a partir de TODAS sus notas, para cuando ningún instante
     * suelto forma acorde (un arpegio): primero todas, luego las 4 y las 3 que más
     * suenan, para dejar fuera las notas de paso. Null si no sale un acorde conocido.
     */
    function _chordFromSegments(segs) {
        const weight = new Map();
        let bass = null;
        for (const seg of segs) {
            const dur = seg.endStep - seg.startStep;
            for (const n of seg.activeNotes) {
                weight.set(n % 12, (weight.get(n % 12) || 0) + dur);
                if (bass === null || n < bass) bass = n;
            }
        }
        const byWeight = [...weight.keys()].sort((a, b) => weight.get(b) - weight.get(a));
        for (const size of [byWeight.length, 4, 3]) {
            if (size < 3 || size > byWeight.length) continue;
            const classes = byWeight.slice(0, size).sort((a, b) => a - b);
            const chord   = findChord(classes, classes.includes(bass % 12) ? bass : null);
            if (chord.root !== null && chord.quality !== 'unknown') return chord;
        }
        return null;
    }

    /**
     * El acorde que más suena en unos segmentos con acorde ya resuelto; los que no
     * lo tienen no pesan. Si ninguno lo tiene, se intenta con todas sus notas.
     * @returns {{ chord, chordFunction, chordDisplay, inversion }}
     */
    function _dominantChord(segs, key, notesOf) {
        const chordWeight = new Map();
        for (const seg of segs) {
            if (!seg.chord || seg.chord.root === null) continue;
            const label = seg.chordDisplay;
            chordWeight.set(label, (chordWeight.get(label) || 0) + seg.endStep - seg.startStep);
        }
        let dominantLabel = null, maxWeight = 0;
        for (const [label, weight] of chordWeight.entries()) {
            if (weight > maxWeight) { maxWeight = weight; dominantLabel = label; }
        }
        if (dominantLabel !== null) {
            const seg = segs.find(s => s.chordDisplay === dominantLabel);
            return { chord: seg.chord, chordFunction: seg.chordFunction || '',
                     chordDisplay: dominantLabel, inversion: seg.inversion || '' };
        }

        const chord = _chordFromSegments(notesOf);
        if (chord) {
            const notes     = [...new Set(notesOf.flatMap(s => s.activeNotes))].sort((a, b) => a - b);
            const inversion = detectInversion(notes, chord.root);
            return { chord, chordFunction: getChordFunction(chord, key),
                     chordDisplay: chord.name + inversion, inversion };
        }
        const sounding = notesOf.some(s => s.activeNotes.length > 0);
        return { chord: { name: sounding ? '?' : '—', root: null, quality: sounding ? 'unknown' : 'none', tensions: [] },
                 chordFunction: '', chordDisplay: sounding ? '?' : '—', inversion: '' };
    }

    function fuseSegments(segments, key, stepsPerUnit) {
        if (!segments || segments.length === 0) return [];

        const buckets = new Map();
        for (const seg of segments) {
            const period = Math.floor(seg.startStep / stepsPerUnit);
            if (!buckets.has(period)) buckets.set(period, []);
            buckets.get(period).push(seg);
        }

        const fused = [];
        for (const [period, segs] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
            const startStep = period * stepsPerUnit;
            const endStep   = startStep + stepsPerUnit;

            const allNotes = new Set();
            for (const seg of segs) seg.activeNotes.forEach(n => allNotes.add(n));

            fused.push({
                startStep,
                endStep,
                activeNotes: [...allNotes].sort((a, b) => a - b),
                ..._dominantChord(segs, key, segs),
                subSegments: segs
            });
        }

        return fused;
    }

    // Cambio de tonalidad: ventana de compases con la que se mide la tonalidad local,
    // ventaja mínima sobre la tonalidad vigente, y compases seguidos que debe durar
    // para aceptarlo (más corto es un adorno, no una modulación).
    const KEY_WINDOW_MEASURES = 8;
    const KEY_CHANGE_MARGIN   = 0.15;
    const KEY_CHANGE_MEASURES = 8;
    // Una frase tiene al menos estos compases (V→I→V→I no son cuatro frases).
    const MIN_PHRASE_MEASURES = 2;

    function _measureProfile(measure) {
        const profile = new Array(12).fill(0);
        for (const beat of measure.beats) {
            for (const seg of beat.subSegments || []) {
                const dur = seg.endStep - seg.startStep;
                for (const n of seg.activeNotes) profile[n % 12] += dur;
            }
        }
        return profile;
    }

    /** La tonalidad de cada compás: `key`, salvo donde otra manda el tiempo suficiente. */
    function _localKeys(measures, key) {
        const profiles = measures.map(_measureProfile);
        const best = measures.map((_, i) => {
            const from = Math.max(0, i - Math.floor(KEY_WINDOW_MEASURES / 2));
            const profile = new Array(12).fill(0);
            for (const p of profiles.slice(from, from + KEY_WINDOW_MEASURES)) p.forEach((v, c) => { profile[c] += v; });
            if (!profile.some(v => v > 0)) return null;
            const local = _bestKey(profile);
            return local.correlation - _keyFit(profile, key.rootClass, key.mode) >= KEY_CHANGE_MARGIN ? local : null;
        });

        const keys = measures.map(() => key);
        for (let i = 0; i < best.length;) {
            let end = i + 1;
            const same = (b) => (best[i] === null ? b === null
                : b !== null && b.rootClass === best[i].rootClass && b.mode === best[i].mode);
            while (end < best.length && same(best[end])) end++;
            if (best[i] && end - i >= KEY_CHANGE_MEASURES) keys.fill(best[i], i, end);
            i = end;
        }
        return keys;
    }

    // ---- CORTES DE FRASE: repetición + cadencia + silencio + longitud ----
    //
    // Cada compás recibe puntos como posible corte y gana la combinación con más
    // puntos. Sin más pruebas sale una rejilla de 4 compases; una repetición o una
    // cadencia claras la desplazan. La cadencia también nombra cómo termina la frase.
    // Son bloques de trabajo regulares, no las frases que marcaría un músico.

    const REPEAT_SIMILARITY = 0.75;   // dos trozos son el mismo con estas notas en común
    const REPEAT_BARS       = { 4: 0.8, 8: 1 };   // largo del trozo → fuerza del corte
    const CUT_WEIGHT        = { repeat: 2.5, cadence: 1.5, silence: 1 };
    const CADENCE_STRENGTH  = { 'auténtica': 1, plagal: 0.8, rota: 0.6, semicadencia: 0.6 };
    // Puntos por longitud de frase. Las cortas e impares restan para no trocear, pero
    // un corte claro (una anacrusa) puede forzarlas.
    const LENGTH_SCORE = { 1: -3, 2: -1, 3: -1, 4: 1.5, 5: -0.5, 6: 0, 7: -0.5, 8: 3, 12: 2, 16: 3 };

    /** Las notas que empiezan en cada compás, como posición en semicorcheas + altura. */
    function _noteBars(channelEvents, ppqn, stepsPerMeasure) {
        const tps  = ppqn / 4;
        const bars = [];
        for (const ev of channelEvents) {
            if (ev.type !== 'noteOn' || ev.velocity === 0) continue;
            const step = Math.round(ev.tick / tps);
            const bar  = Math.floor(step / stepsPerMeasure);
            while (bars.length <= bar) bars.push(new Set());
            bars[bar].add((step - bar * stepsPerMeasure) * 128 + ev.note);
        }
        return bars;
    }

    /** Parte de notas en común entre los L compases desde `a` y desde `b`. */
    function _similarity(bars, a, b, L) {
        let common = 0, joint = 0;
        for (let k = 0; k < L; k++) {
            const x = bars[a + k], y = bars[b + k];
            if (!x || !y) return 0;
            let c = 0;
            for (const n of x) if (y.has(n)) c++;
            common += c;
            joint  += x.size + y.size - c;
        }
        return joint ? common / joint : 0;
    }

    /** Fuerza de cada compás como borde de un bloque que se repite (matriz de autosimilitud). */
    function _repeatEdges(bars) {
        const n     = bars.length;
        const edges = new Float32Array(n + 1);
        const mark  = (bar, strength) => { edges[bar] = Math.max(edges[bar], strength); };
        for (const [size, strength] of Object.entries(REPEAT_BARS)) {
            const L = Number(size);
            for (let a = 0; a + L <= n; a++) {
                if (!bars[a].size) continue;
                for (let b = a + L; b + L <= n; b++) {
                    if (_similarity(bars, a, b, L) < REPEAT_SIMILARITY) continue;
                    // Solo es borde donde el parecido empieza o termina.
                    if (a === 0 || _similarity(bars, a - 1, b - 1, 1) < REPEAT_SIMILARITY) { mark(a, strength); mark(b, strength); }
                    if (_similarity(bars, a + L, b + L, 1) < REPEAT_SIMILARITY) { mark(a + L, strength); mark(b + L, strength); }
                }
            }
        }
        return edges;
    }

    /** Los compases de corte (de 0 a n) que más puntos suman. */
    function _bestCuts(n, cutScore) {
        const best = new Float64Array(n + 1).fill(-Infinity);
        const from = new Int32Array(n + 1).fill(-1);
        best[0] = 0;
        for (let i = 1; i <= n; i++) {
            for (const [size, points] of Object.entries(LENGTH_SCORE)) {
                const j = i - Number(size);
                if (j < 0 || best[j] === -Infinity) continue;
                const total = best[j] + points + (i === n ? 0 : cutScore[i]);
                if (total > best[i]) { best[i] = total; from[i] = j; }
            }
        }
        const cuts = [];
        for (let i = n; i > 0; i = from[i]) cuts.unshift(i);
        return [0, ...cuts];
    }

    /**
     * Frases de una pieza. `noteBars` (de _noteBars) son las notas por compás: con
     * ellas se corta por _bestCuts; sin ellas, solo por cadencias. El cadenceType de
     * una frase es '' si no termina en cadencia y 'final' en la última.
     */
    function detectPhrases(fusedSegments, key, stepsPerMeasure = 16, noteBars = null) {
        if (!fusedSegments || fusedSegments.length < 2) return [];

        const measureMap = new Map();

        for (const seg of fusedSegments) {
            const m = Math.floor(seg.startStep / stepsPerMeasure);
            if (!measureMap.has(m)) measureMap.set(m, []);
            measureMap.get(m).push(seg);
        }

        const measures = [];
        for (const [m, segs] of [...measureMap.entries()].sort((a, b) => a[0] - b[0])) {
            measures.push({
                measureIndex: m,
                startStep:    m * stepsPerMeasure,
                endStep:      (m + 1) * stepsPerMeasure,
                ..._dominantChord(segs, key, segs.flatMap(s => s.subSegments || [])),
                activeNotes:  [...new Set(segs.flatMap(s => s.activeNotes))].sort((a, b) => a - b),
                beats:        segs
            });
        }

        if (measures.length < 2) return [];

        const keys = _localKeys(measures, key);

        function _degree(measure, k) {
            if (!measure.chord || measure.chord.root === null) return null;
            return (measure.chord.root - k.rootClass + 12) % 12;
        }

        function _cadenceType(dA, dB, k) {
            if (dA === null || dB === null) return null;
            if (dA === 7 && dB === 0) return 'auténtica';
            if (dA === 7 && dB === (k.mode === 'minor' ? 8 : 9)) return 'rota';
            if (dA === 5 && dB === 0) return 'plagal';
            if (dA === 0 && dB === 7) return 'semicadencia';
            return null;
        }

        const phrases = [];

        function _pushPhrase(from, to, type) {
            const mSegs       = measures.slice(from, to);
            const lastMeasure = mSegs[mSegs.length - 1];
            const degrees     = mSegs.map((m, i) => romanDegree(m.chord, keys[from + i]));

            phrases.push({
                startStep:    mSegs[0].startStep,
                endStep:      lastMeasure.endStep,
                activeNotes:  [...new Set(mSegs.flatMap(m => m.activeNotes))].sort((a, b) => a - b),
                chords:       mSegs.map(m => m.chordDisplay || '—'),
                degrees,
                cadenceType:  type,
                chordDisplay: degrees.join('–'),
                chord:        lastMeasure.chord,
                chordFunction: type,
                key:          keys[to - 1],
                subSegments:  mSegs.flatMap(m => m.beats)
            });
        }

        // La frase termina EN el acorde de llegada, que es el que la cierra.
        const cadenceAt = (i) => {
            if (i >= measures.length - 1) return null;
            const k = keys[i + 1];
            return _cadenceType(_degree(measures[i], k), _degree(measures[i + 1], k), k);
        };

        if (noteBars) {
            const n     = measures[measures.length - 1].measureIndex + 1;
            const bars  = Array.from({ length: n }, (_, b) => noteBars[b] || new Set());   // con notas sostenidas al final, puede haber menos
            const edges = _repeatEdges(bars);
            const cadenceTypes = new Map();   // compás en que acaba la frase → cadencia
            for (let i = 0; i < measures.length - 1; i++) {
                const type = cadenceAt(i);
                if (type && measures[i + 1].measureIndex === measures[i].measureIndex + 1) {
                    cadenceTypes.set(measures[i + 1].measureIndex + 1, type);
                }
            }
            const cutScore = Array.from({ length: n + 1 }, (_, bar) => {
                const silence = bar > 0 && bar < n && !bars[bar - 1].size && bars[bar].size ? 1 : 0;
                return CUT_WEIGHT.repeat * edges[bar]
                     + CUT_WEIGHT.cadence * (CADENCE_STRENGTH[cadenceTypes.get(bar)] || 0)
                     + CUT_WEIGHT.silence * silence;
            });

            const cuts = _bestCuts(n, cutScore);
            for (let c = 0; c < cuts.length - 1; c++) {
                const from = measures.findIndex(m => m.measureIndex >= cuts[c]);
                let   to   = measures.findIndex(m => m.measureIndex >= cuts[c + 1]);
                if (to < 0) to = measures.length;
                if (from === to) continue;   // solo silencio
                _pushPhrase(from, to, cadenceTypes.get(cuts[c + 1]) || (cuts[c + 1] === n ? 'final' : ''));
            }
            return phrases;
        }

        let phraseStart = 0;
        for (let i = 0; i < measures.length - 1; i++) {
            const type = cadenceAt(i);
            if (!type || i < phraseStart || i + 2 - phraseStart < MIN_PHRASE_MEASURES) continue;
            // I→V seguido de V→I: las frases suelen ser pares, y eso decide cuál cierra.
            if (type === 'semicadencia' && cadenceAt(i + 1) && (i + 2 - phraseStart) % 2 === 1) continue;
            _pushPhrase(phraseStart, i + 2, type);
            phraseStart = i + 2;
        }

        // Lo que queda es la última frase; un compás suelto se une a la anterior.
        const left = measures.length - phraseStart;
        if (left >= MIN_PHRASE_MEASURES || (left > 0 && phrases.length === 0)) {
            _pushPhrase(phraseStart, measures.length, 'final');
        } else if (left > 0) {
            const type = phrases.pop().cadenceType;
            const from = measures.findIndex(m => m.startStep >= (phrases.length ? phrases[phrases.length - 1].endStep : 0));
            _pushPhrase(from, measures.length, type);
        }

        return phrases;
    }

    /**
     * Análisis armónico completo de un conjunto de eventos de canal.
     * @param {Array}  channelEvents      eventos noteOn/noteOff del canal
     * @param {number} ppqn               pulsos por negra
     * @param {number} totalTicks         duración total en ticks
     * @param {number} fusionStepsPerUnit pasos por bloque de fusión
     * @param {number} stepsPerMeasure    pasos por compás (según el compás de la pieza)
     * @returns {{ key, segments, fusedSegments, phraseSegments } | null}
     */
    function analyzeChannelEvents(channelEvents, ppqn, totalTicks, fusionStepsPerUnit, stepsPerMeasure = 16) {
        if (!channelEvents || channelEvents.length === 0) return null;
        const key            = detectKey(channelEvents, totalTicks);
        const segments       = getHarmonicSegments(channelEvents, ppqn, totalTicks);
        const analyzed       = analyzeChordsOnSegments(segments, key);
        const fusedSegments  = fuseSegments(analyzed, key, fusionStepsPerUnit);
        const phraseSegments = detectPhrases(fusedSegments, key, stepsPerMeasure, _noteBars(channelEvents, ppqn, stepsPerMeasure));
        return { key, segments: analyzed, fusedSegments, phraseSegments };
    }

    // ---- API expuesta (global en main thread y en worker) ----
    root.HarmonicCore = {
        // primitivas de segmentación
        getAllChangeTicks, buildSegments, mergeSegments, roundSegmentsToSteps,
        getHarmonicSegments,
        // tonalidad / acordes
        detectKey, findChord, getChordFunction, romanDegree, detectInversion,
        analyzeChordsOnSegments, fuseSegments, detectPhrases,
        // punto de entrada completo
        analyzeChannelEvents,
    };
})(typeof self !== 'undefined' ? self : this);
