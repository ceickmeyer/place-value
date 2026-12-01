// Tiny synthesized sound effects (Web Audio, no files).

let ctx: AudioContext | null = null;
let enabled = true;

export function setSound(on: boolean) {
	enabled = on;
}

/** Call from a user gesture (iPad won't play audio until one happens). */
export function unlockAudio() {
	try {
		if (!ctx) ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
		if (ctx.state === 'suspended') ctx.resume();
	} catch {}
}

function out(gain: number, at: number) {
	const g = ctx!.createGain();
	g.gain.setValueAtTime(gain, at);
	g.connect(ctx!.destination);
	return g;
}

function tone(freq: number, start: number, dur: number, opts: { type?: OscillatorType; gain?: number; to?: number } = {}) {
	const t = ctx!.currentTime + start;
	const o = ctx!.createOscillator();
	o.type = opts.type ?? 'sine';
	o.frequency.setValueAtTime(freq, t);
	if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
	const g = out(0.0001, t);
	g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.2, t + 0.012);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	o.connect(g);
	o.start(t);
	o.stop(t + dur + 0.05);
}

function noise(start: number, dur: number, opts: { gain?: number; from?: number; to?: number; q?: number } = {}) {
	const c = ctx!;
	const t = c.currentTime + start;
	const len = Math.ceil(c.sampleRate * dur);
	const buf = c.createBuffer(1, len, c.sampleRate);
	const data = buf.getChannelData(0);
	for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
	const src = c.createBufferSource();
	src.buffer = buf;
	const f = c.createBiquadFilter();
	f.type = 'bandpass';
	f.Q.value = opts.q ?? 1.5;
	f.frequency.setValueAtTime(opts.from ?? 1200, t);
	if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
	const g = out(0.0001, t);
	g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.3, t + dur * 0.3);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	src.connect(f).connect(g);
	src.start(t);
	src.stop(t + dur + 0.05);
}

function ready() {
	if (!enabled) return false;
	unlockAudio();
	return !!ctx;
}

/** Explode: a pop, then ten little plinks as the pieces land. */
export function explodeSound(landAt: number[]) {
	if (!ready()) return;
	noise(0, 0.14, { gain: 0.45, from: 1800, to: 500, q: 0.8 });
	tone(220, 0, 0.18, { type: 'triangle', gain: 0.35, to: 70 });
	const notes = [1319, 1175, 1047, 988, 880, 784, 698, 659, 587, 523]; // tumbling down
	landAt.forEach((s, j) => tone(notes[j % notes.length], s, 0.09, { type: 'triangle', gain: 0.09 }));
}

/** Combine, part 1: ten disks being sucked together. */
export function gatherSound(dur: number) {
	if (!ready()) return;
	noise(0, dur, { gain: 0.22, from: 300, to: 2600, q: 2.5 });
	tone(180, 0, dur, { type: 'sine', gain: 0.08, to: 520 });
}

/** Combine, part 2: the new disk lands in its place. */
export function landSound() {
	if (!ready()) return;
	tone(523, 0, 0.5, { gain: 0.16 });
	tone(784, 0.07, 0.6, { gain: 0.14 });
	tone(1047, 0.14, 0.7, { gain: 0.12 });
	noise(0, 0.06, { gain: 0.2, from: 700, q: 1 });
}

/** Soft "nope" for a drop that isn't allowed. */
export function nopeSound() {
	if (!ready()) return;
	tone(260, 0, 0.12, { type: 'square', gain: 0.05, to: 200 });
	tone(200, 0.12, 0.16, { type: 'square', gain: 0.05, to: 150 });
}
