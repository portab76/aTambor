// ============================================================
// midi-parser.js — Lectura y parseo de archivos MIDI
// Usa jasmid (stream.js + midifile.js) directamente.
// Depende de: state.js
// ============================================================

import { state } from './state.js';

const GM_INSTRUMENTS = [
    "Acoustic Grand Piano","Bright Acoustic Piano","Electric Grand Piano","Honky-tonk Piano",
    "Electric Piano 1","Electric Piano 2","Harpsichord","Clavinet",
    "Celesta","Glockenspiel","Music Box","Vibraphone","Marimba","Xylophone","Tubular Bells","Dulcimer",
    "Drawbar Organ","Percussive Organ","Rock Organ","Church Organ","Reed Organ","Accordion","Harmonica","Tango Accordion",
    "Acoustic Guitar (nylon)","Acoustic Guitar (steel)","Electric Guitar (jazz)","Electric Guitar (clean)",
    "Electric Guitar (muted)","Overdriven Guitar","Distortion Guitar","Guitar Harmonics",
    "Acoustic Bass","Electric Bass (finger)","Electric Bass (pick)","Fretless Bass",
    "Slap Bass 1","Slap Bass 2","Synth Bass 1","Synth Bass 2",
    "Violin","Viola","Cello","Contrabass","Tremolo Strings","Pizzicato Strings","Orchestral Harp","Timpani",
    "String Ensemble 1","String Ensemble 2","Synth Strings 1","Synth Strings 2",
    "Choir Aahs","Voice Oohs","Synth Choir","Orchestra Hit",
    "Trumpet","Trombone","Tuba","Muted Trumpet","French Horn","Brass Section","Synth Brass 1","Synth Brass 2",
    "Soprano Sax","Alto Sax","Tenor Sax","Baritone Sax",
    "Oboe","English Horn","Bassoon","Clarinet",
    "Piccolo","Flute","Recorder","Pan Flute","Blown Bottle","Shakuhachi","Whistle","Ocarina",
    "Lead 1 (square)","Lead 2 (sawtooth)","Lead 3 (calliope)","Lead 4 (chiff)",
    "Lead 5 (charang)","Lead 6 (voice)","Lead 7 (fifths)","Lead 8 (bass+lead)",
    "Pad 1 (new age)","Pad 2 (warm)","Pad 3 (polysynth)","Pad 4 (choir)",
    "Pad 5 (bowed)","Pad 6 (metallic)","Pad 7 (halo)","Pad 8 (sweep)",
    "FX 1 (rain)","FX 2 (soundtrack)","FX 3 (crystal)","FX 4 (atmosphere)",
    "FX 5 (brightness)","FX 6 (goblins)","FX 7 (echoes)","FX 8 (sci-fi)",
    "Sitar","Banjo","Shamisen","Koto","Kalimba","Bagpipe","Fiddle","Shanai",
    "Tinkle Bell","Agogo","Steel Drums","Woodblock","Taiko Drum","Melodic Tom","Synth Drum","Reverse Cymbal",
    "Guitar Fret Noise","Breath Noise","Seashore","Bird Tweet","Telephone Ring","Helicopter","Applause","Gunshot"
];

/**
 * Parsea un archivo MIDI desde su representación binaria (string de bytes).
 * FUNCIÓN PURA: no toca el estado ni el DOM (la usa la biblioteca MIDI).
 *
 * @param {string} binaryString - Resultado de FileReader.readAsArrayBuffer convertido a string
 * @returns {Object} { ppqn, rawEvents, tempoMap, totalTicks, instrumentNames, timeSig,
 *                     trackCount, channelsWithNotes, bpm }  ó  { error }
 */
export function parseMIDI(binaryString) {
    let parsed;
    try {
        parsed = MidiFile(binaryString);  // jasmid
    } catch (e) {
        return { error: String(e) };
    }

    // ticksPerBeat = PPQN según la nomenclatura de jasmid
    const ppqn      = parsed.header.ticksPerBeat || 96;
    const rawEvents = [];
    const tempoMap  = [];   // setTempo del archivo; el 120 por defecto se añade al final si falta
    // Compás por defecto (el meta-evento lo sobreescribirá si existe)
    let timeSig = { numerator: 4, denominator: 4, stepsPerMeasure: 16, stepsPerBeat: 4 };
    const channelInstruments = {};

    // Cada pista usa deltaTime relativo → acumulamos ticks absolutos por pista
    for (const track of parsed.tracks) {
        let absoluteTick = 0;
        for (const ev of track) {
            absoluteTick += ev.deltaTime;

            if (ev.type === 'channel') {
                const ch = ev.channel;
                if (ev.subtype === 'noteOn' && ev.velocity > 0) {
                    rawEvents.push({ tick: absoluteTick, type: 'noteOn',  channel: ch, note: ev.noteNumber, velocity: ev.velocity });
                } else if (ev.subtype === 'noteOff' || (ev.subtype === 'noteOn' && ev.velocity === 0)) {
                    rawEvents.push({ tick: absoluteTick, type: 'noteOff', channel: ch, note: ev.noteNumber, velocity: 0 });
                } else if (ev.subtype === 'programChange') {
                    channelInstruments[ch] = ev.programNumber;
                }
            } else if (ev.type === 'meta' && ev.subtype === 'setTempo') {
                tempoMap.push({ tick: absoluteTick, bpm: 60000000 / ev.microsecondsPerBeat });
            } else if (ev.type === 'meta' && ev.subtype === 'timeSignature') {
                // Guardamos el primer evento de compás encontrado
                if (timeSig.numerator === 4 && timeSig.denominator === 4 && absoluteTick === 0) {
                    // jasmid ya convierte el denominador a valor real (4, 8, 16…)
                    const num = ev.numerator;
                    const den = ev.denominator;
                    const spb = Math.round(16 / den);   // steps por tiempo
                    const spm = num * spb;               // steps por compás
                    timeSig = { numerator: num, denominator: den, stepsPerMeasure: spm, stepsPerBeat: spb };
                }
            }
        }
    }

    // Orden temporal; a tick igual vale el último. Sin tempo en el tick 0 rige el
    // 120 BPM por defecto del estándar MIDI hasta el primer setTempo.
    tempoMap.sort((a, b) => a.tick - b.tick);
    for (let i = tempoMap.length - 1; i > 0; i--) {
        if (tempoMap[i - 1].tick === tempoMap[i].tick) tempoMap.splice(i - 1, 1);
    }
    const bpm = Math.round(tempoMap[0]?.bpm || 120);   // tempo inicial del archivo (lo que muestra la biblioteca)
    if (!tempoMap.length || tempoMap[0].tick > 0) tempoMap.unshift({ tick: 0, bpm: 120 });
    const totalTicks = rawEvents.length > 0 ? Math.max(...rawEvents.map(e => e.tick)) : 0;

    const instrumentNames = [];
    for (let ch = 0; ch < 16; ch++) {
        const prog = channelInstruments[ch];
        instrumentNames[ch] = (prog !== undefined) ? (GM_INSTRUMENTS[prog] || `Prog ${prog}`) : `Canal ${ch + 1}`;
    }

    const channelsWithNotes = new Set();
    rawEvents.forEach(e => { if (e.type === 'noteOn') channelsWithNotes.add(e.channel); });

    return {
        ppqn, rawEvents, tempoMap, totalTicks, instrumentNames, timeSig,
        trackCount:        parsed.tracks.length,
        channelsWithNotes: Array.from(channelsWithNotes),
        bpm,
    };
}

/**
 * Parsea un archivo MIDI y vuelca el resultado en el estado global (ppqn,
 * rawEvents, tempoMap, totalTicks, instrumentNames, midiData, currentTimeSig).
 * NO toca el DOM. Se conserva por compatibilidad (tests); la app carga los MIDI
 * a través de la biblioteca (midi-library.js → parseMIDI).
 *
 * @param {string} binaryString
 * @returns {Object} el mismo resultado que parseMIDI (con `error` si es inválido)
 */
export function loadMIDIFile(binaryString) {
    const r = parseMIDI(binaryString);
    if (r.error) return r;
    state.ppqn            = r.ppqn;
    state.rawEvents       = r.rawEvents;
    state.tempoMap        = r.tempoMap;
    state.totalTicks      = r.totalTicks;
    state.currentTimeSig  = r.timeSig;
    state.instrumentNames = r.instrumentNames;
    state.midiData = { ppqn: r.ppqn, totalTicks: r.totalTicks, rawEvents: r.rawEvents, tempoMap: r.tempoMap };
    return r;
}
