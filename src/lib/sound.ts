// Weird little synthesized sound effects (Web Audio, no files).
// Most events pick one of several variants at random, with a bit of pitch jitter,
// so the same action rarely sounds exactly the same twice.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = true;

export function setSound(on: boolean) {
	enabled = on;
}

/** Call from a user gesture (iPad won't play audio until one happens). */
export function unlockAudio() {
	try {
		if (!ctx) {
			ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
			const comp = ctx.createDynamicsCompressor();
			comp.threshold.value = -14;
			comp.ratio.value = 6;
			master = ctx.createGain();
			master.gain.value = 0.9;
			master.connect(comp).connect(ctx.destination);
		}
		if (ctx.state === 'suspended') ctx.resume();
	} catch {}
}

function ready() {
	if (!enabled) return false;
	unlockAudio();
	return !!ctx && ctx.state !== 'closed';
}

// ---------- helpers ----------
const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const jit = (x: number, amt = 0.06) => x * (1 + rnd(-amt, amt));
const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
const now = () => ctx!.currentTime;

/** Gain envelope: quick attack to `peak`, exponential fade to silence by `at + dur`. */
function env(at: number, dur: number, peak: number, attack = 0.01) {
	const g = ctx!.createGain();
	g.gain.setValueAtTime(0.0001, at);
	g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + Math.min(attack, dur * 0.5));
	g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
	g.connect(master!);
	return g;
}

/** Glide a parameter through evenly spaced points. */
function glide(param: AudioParam, at: number, dur: number, pts: number | number[], exp = true) {
	const list = Array.isArray(pts) ? pts : [pts];
	param.setValueAtTime(list[0], at);
	for (let i = 1; i < list.length; i++) {
		const t = at + (dur * i) / (list.length - 1);
		if (exp) param.exponentialRampToValueAtTime(Math.max(1, list[i]), t);
		else param.linearRampToValueAtTime(list[i], t);
	}
}

type Voice = {
	type?: OscillatorType;
	f: number | number[]; // pitch, or a pitch path across the note
	gain?: number;
	attack?: number;
	vib?: [rate: number, depthHz: number, depthEndHz?: number]; // wobble
	filter?: { type?: BiquadFilterType; f: number | number[]; q?: number };
	fm?: [ratio: number, index: number]; // frequency modulation: weird metallic / alien tones
};

/** One synth note starting `start` seconds from now. */
function voice(start: number, dur: number, v: Voice) {
	const c = ctx!;
	const at = now() + start;
	const o = c.createOscillator();
	o.type = v.type ?? 'sine';
	glide(o.frequency, at, dur, v.f);
	const base = Array.isArray(v.f) ? v.f[0] : v.f;
	const extras: OscillatorNode[] = [];
	if (v.vib) {
		const l = c.createOscillator();
		const lg = c.createGain();
		l.frequency.value = v.vib[0];
		lg.gain.setValueAtTime(v.vib[1], at);
		if (v.vib[2] !== undefined) lg.gain.exponentialRampToValueAtTime(Math.max(0.01, v.vib[2]), at + dur);
		l.connect(lg).connect(o.frequency);
		extras.push(l);
	}
	if (v.fm) {
		const m = c.createOscillator();
		const mg = c.createGain();
		glide(m.frequency, at, dur, (Array.isArray(v.f) ? v.f : [v.f]).map((f) => f * v.fm![0]));
		mg.gain.setValueAtTime(base * v.fm[1], at);
		mg.gain.exponentialRampToValueAtTime(Math.max(1, base * v.fm[1] * 0.05), at + dur);
		m.connect(mg).connect(o.frequency);
		extras.push(m);
	}
	let node: AudioNode = o;
	if (v.filter) {
		const f = c.createBiquadFilter();
		f.type = v.filter.type ?? 'bandpass';
		f.Q.value = v.filter.q ?? 3;
		glide(f.frequency, at, dur, v.filter.f);
		node = node.connect(f);
	}
	node.connect(env(at, dur, v.gain ?? 0.15, v.attack));
	for (const n of [o, ...extras]) {
		n.start(at);
		n.stop(at + dur + 0.05);
	}
}

let noiseBuf: AudioBuffer | null = null;
/** Filtered noise: swooshes, pops, slurps, rattles. */
function hiss(start: number, dur: number, opts: { f?: number | number[]; q?: number; gain?: number; type?: BiquadFilterType; attack?: number } = {}) {
	const c = ctx!;
	const at = now() + start;
	if (!noiseBuf) {
		noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
		const d = noiseBuf.getChannelData(0);
		for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
	}
	const src = c.createBufferSource();
	src.buffer = noiseBuf;
	src.loop = true;
	const f = c.createBiquadFilter();
	f.type = opts.type ?? 'bandpass';
	f.Q.value = opts.q ?? 1.5;
	glide(f.frequency, at, dur, opts.f ?? 1200);
	src.connect(f).connect(env(at, dur, opts.gain ?? 0.25, opts.attack ?? dur * 0.3));
	src.start(at, Math.random());
	src.stop(at + dur + 0.05);
}

// ---------- instruments ----------
/** A rubber duck / quack: buzzy saw through a sweeping "mouth". */
function quack(start: number, f = 260, dur = 0.16, gain = 0.14) {
	voice(start, dur, { type: 'sawtooth', f: [f * 1.15, f, f * 0.8], gain, filter: { f: [700, 1700, 600], q: 5 } });
}
/** A kazoo note: saw + nasal band + wobble. */
function kazoo(start: number, f: number, dur: number, gain = 0.1) {
	voice(start, dur, { type: 'sawtooth', f, gain, attack: 0.03, vib: [6, f * 0.025], filter: { f: [900, 1300], q: 4 } });
	hiss(start, dur, { f: 2200, q: 2, gain: gain * 0.3, attack: 0.03 });
}
/** A spring: twangy pitch with fast fading wobble. */
function boing(start: number, f = 140, dur = 0.55, gain = 0.2) {
	voice(start, dur, { type: 'triangle', f: [f, f * 1.35], gain, attack: 0.004, vib: [rnd(14, 20), f * 0.45, f * 0.02] });
}
/** A water drop "bloop": quick upward sine sweep. */
function bloop(start: number, f = 300, gain = 0.2) {
	voice(start, 0.11, { f: [f, f * 3.2], gain, attack: 0.003 });
}
/** A squeaky toy chirp. */
function squeak(start: number, f = 1400, gain = 0.07) {
	voice(start, 0.12, { type: 'square', f: [f, f * 1.6, f * 1.1], gain, filter: { type: 'lowpass', f: 4000, q: 1 } });
}
/** A short cartoony pop. */
function pop(start: number, gain = 0.3) {
	hiss(start, 0.07, { f: [2500, 700], q: 0.9, gain, attack: 0.002 });
	voice(start, 0.08, { f: [900, 180], gain: gain * 0.6, attack: 0.002 });
}

// ---------- events ----------

/** Picking up a pile: a tiny rising "bwip". Bigger piles sound lower. */
export function pickUpSound(k = 1) {
	if (!ready()) return;
	const f = jit(700 / Math.pow(Math.min(k, 30), 0.15));
	pick([
		() => voice(0, 0.09, { type: 'triangle', f: [f, f * 2.2], gain: 0.1, attack: 0.003 }),
		() => voice(0, 0.1, { f: [f * 0.8, f * 1.9], gain: 0.12, attack: 0.003, vib: [40, f * 0.15] }),
		() => squeak(0, f * 1.4, 0.05)
	])();
}

/** Dropping disks onto a pile: plops, one per disk (up to a handful). */
export function putSound(k = 1) {
	if (!ready()) return;
	const n = Math.min(k, 6);
	const style = pick(['bloop', 'boop', 'quack']);
	for (let j = 0; j < n; j++) {
		const t = j * 0.055;
		if (style === 'bloop') bloop(t, jit(260 + j * 30, 0.12), 0.16);
		else if (style === 'boop') voice(t, 0.09, { type: 'square', f: [jit(500 + j * 60, 0.05), 240], gain: 0.05, filter: { type: 'lowpass', f: 1600, q: 2 } });
		else quack(t, jit(300 + j * 25, 0.08), 0.11, 0.07);
	}
}

/** Disks going into the take-away row: a slurp. */
export function takeSound(k = 1) {
	if (!ready()) return;
	const dur = 0.2 + Math.min(k, 10) * 0.02;
	hiss(0, dur, { f: [400, 3200], q: 6, gain: 0.3, attack: 0.02 });
	voice(0, dur, { f: [200, 900], gain: 0.08, vib: [25, 60] });
	bloop(dur, 500, 0.12);
}

/** Put together, part 1: ten disks being pulled together. Random weird variant. */
export function gatherSound(dur: number) {
	if (!ready()) return;
	pick([
		// slide whistle going up
		() => {
			voice(0, dur, { f: [jit(330), 1500], gain: 0.13, attack: 0.08, vib: [7, 30] });
			hiss(0, dur, { f: [300, 2600], q: 3, gain: 0.08 });
		},
		// vacuum cleaner gulp
		() => {
			hiss(0, dur, { f: [200, 4000], q: 2, gain: 0.25, type: 'bandpass' });
			voice(0, dur, { type: 'sawtooth', f: [55, 140], gain: 0.06, filter: { type: 'lowpass', f: [200, 900], q: 6 } });
		},
		// alien power-up
		() => {
			voice(0, dur, { f: [jit(200), 900], gain: 0.1, fm: [1.5, 3], vib: [11, 25] });
			voice(0, dur, { type: 'square', f: [100, 400], gain: 0.03, filter: { type: 'lowpass', f: [400, 2500], q: 8 } });
		},
		// wobbly "wub wub wub" winding up
		() => {
			voice(0, dur, { type: 'sawtooth', f: [70, 160], gain: 0.12, filter: { type: 'lowpass', f: [300, 1800], q: 12 }, vib: [9, 15] });
			for (let j = 0; j < 6; j++) squeak((dur * j) / 6, 600 + j * 180, 0.025);
		}
	])();
}

/** Put together, part 2: the new disk lands. A spring, a ding and a surprise. */
export function landSound() {
	if (!ready()) return;
	pick([
		() => {
			boing(0, jit(130, 0.1));
			voice(0.04, 0.6, { f: 1568, gain: 0.07, fm: [3.5, 1.2] }); // bell
		},
		() => {
			pop(0, 0.25);
			[523, 659, 784, 1047].forEach((f, j) => squeak(0.05 + j * 0.06, f * 1.5, 0.05));
		},
		() => {
			boing(0, jit(220, 0.1), 0.45, 0.16);
			quack(0.12, 330, 0.12, 0.1);
			quack(0.26, 440, 0.16, 0.1);
		},
		() => {
			// metallic "ka-CHUNK" plus a sparkle
			hiss(0, 0.09, { f: 900, q: 1, gain: 0.3, attack: 0.002 });
			voice(0, 0.4, { f: jit(196), gain: 0.14, fm: [1.41, 6] });
			voice(0.1, 0.5, { f: 2093, gain: 0.05, vib: [30, 60] });
		}
	])();
}

/** Break apart: a pop, then ten little landings as the pieces arrive. */
export function explodeSound(landAt: number[]) {
	if (!ready()) return;
	pick([
		() => {
			pop(0, 0.4);
			voice(0, 0.2, { type: 'triangle', f: [240, 60], gain: 0.3 });
		},
		() => {
			hiss(0, 0.25, { f: [3000, 200], q: 0.7, gain: 0.35, attack: 0.003 });
			voice(0, 0.3, { type: 'sawtooth', f: [120, 40], gain: 0.12, filter: { type: 'lowpass', f: 600 } });
		},
		() => {
			pop(0, 0.3);
			kazoo(0.02, 180, 0.18, 0.08); // a raspberry
		}
	])();
	const style = pick(['plink', 'squeak', 'bloop', 'quack']);
	const notes = [1319, 1175, 1047, 988, 880, 784, 698, 659, 587, 523]; // tumbling down
	landAt.forEach((s, j) => {
		const f = notes[j % notes.length];
		if (style === 'plink') voice(s, 0.09, { type: 'triangle', f, gain: 0.08 });
		else if (style === 'squeak') squeak(s, f, 0.035);
		else if (style === 'bloop') bloop(s, f / 3, 0.09);
		else quack(s, f / 4, 0.08, 0.05);
	});
}

/** Disks dropped in the trash: crunch, then a sad slide down. */
export function trashSound() {
	if (!ready()) return;
	hiss(0, 0.18, { f: [1500, 300], q: 0.8, gain: 0.3, attack: 0.003 });
	pick([
		() => voice(0.08, 0.5, { type: 'sawtooth', f: [400, 90], gain: 0.07, filter: { type: 'lowpass', f: 1200 }, vib: [8, 12] }),
		() => [0, 0.18, 0.36].forEach((t, j) => kazoo(0.1 + t, 300 - j * 30, 0.16, 0.06)),
		() => hiss(0.1, 0.6, { f: [2000, 150], q: 8, gain: 0.2 }) // flush
	])();
}

/** Something that isn't allowed: a goofy "meh". */
export function nopeSound() {
	if (!ready()) return;
	pick([
		() => {
			quack(0, 220, 0.14, 0.09);
			quack(0.15, 170, 0.2, 0.09);
		},
		() => voice(0, 0.3, { type: 'square', f: [260, 150], gain: 0.05, vib: [16, 20], filter: { type: 'lowpass', f: 1200 } }),
		() => {
			voice(0, 0.12, { type: 'triangle', f: 110, gain: 0.2, attack: 0.002 }); // bonk
			hiss(0, 0.05, { f: 600, q: 1, gain: 0.2, attack: 0.002 });
		}
	])();
}

/** A new problem: dice rattle, then a weird little announcement. */
export function newProblemSound() {
	if (!ready()) return;
	for (let j = 0; j < 7; j++) hiss(j * 0.045 + rnd(0, 0.02), 0.035, { f: jit(3000, 0.3), q: 4, gain: 0.25, attack: 0.002 });
	const t = 0.36;
	pick([
		() => [392, 523, 659, 784].forEach((f, j) => kazoo(t + j * 0.09, f, j === 3 ? 0.3 : 0.1, 0.08)),
		() => {
			voice(t, 0.5, { f: [300, 1200, 500, 1600], gain: 0.1, fm: [2.01, 2] }); // UFO
			voice(t, 0.5, { f: 80, gain: 0.05, type: 'sawtooth', filter: { type: 'lowpass', f: 300 }, vib: [12, 8] });
		},
		() => [0, 1, 2].forEach((j) => boing(t + j * 0.12, 120 + j * 60, 0.35, 0.12)),
		() => {
			quack(t, 300);
			quack(t + 0.15, 300);
			quack(t + 0.3, 450, 0.25);
		}
	])();
}

/** The disks now show the answer: a magic shimmer (the card is ready to flip). */
export function readySound() {
	if (!ready()) return;
	[1047, 1319, 1568, 2093, 2637].forEach((f, j) => voice(j * 0.06, 0.5, { f: jit(f, 0.01), gain: 0.05, vib: [9, 20] }));
	hiss(0, 0.5, { f: [6000, 9000], q: 3, gain: 0.06 });
}

/** The answer card flips over: a fwip and a weird fanfare. */
export function flipSound() {
	if (!ready()) return;
	hiss(0, 0.12, { f: [800, 4000], q: 2, gain: 0.25, attack: 0.005 });
	const t = 0.15;
	pick([
		// kazoo fanfare
		() => {
			[523, 523, 523, 698].forEach((f, j) => kazoo(t + j * 0.12, f, j === 3 ? 0.5 : 0.1, 0.09));
		},
		// duck choir
		() => [262, 330, 392, 523].forEach((f, j) => quack(t + j * 0.11, f, j === 3 ? 0.3 : 0.12, 0.1)),
		// robot celebration
		() => {
			[0, 1, 2, 3, 4, 5].forEach((j) => voice(t + j * 0.07, 0.07, { type: 'square', f: pick([523, 784, 1047, 1319]), gain: 0.04 }));
			voice(t + 0.45, 0.6, { f: 1047, gain: 0.08, fm: [2, 4], vib: [8, 15] });
		},
		// springs and bells
		() => {
			boing(t, 150);
			boing(t + 0.15, 200);
			[1568, 2093, 2637].forEach((f, j) => voice(t + 0.3 + j * 0.08, 0.7, { f, gain: 0.06, fm: [3.5, 1] }));
		}
	])();
}

/** Undo: a tape rewinding. */
export function undoSound() {
	if (!ready()) return;
	voice(0, 0.25, { type: 'sawtooth', f: [900, 300], gain: 0.05, filter: { type: 'lowpass', f: 2000 }, vib: [30, 80] });
	hiss(0, 0.25, { f: [4000, 1000], q: 3, gain: 0.08 });
}

/** Reset: a whoosh and a "boop-boop". */
export function resetSound() {
	if (!ready()) return;
	hiss(0, 0.35, { f: [300, 3000, 400], q: 1.5, gain: 0.2 });
	bloop(0.3, 220, 0.15);
	bloop(0.42, 330, 0.15);
}

/** Clear everything: everything gets sucked down a drain. */
export function clearSound() {
	if (!ready()) return;
	hiss(0, 0.8, { f: [3000, 100], q: 5, gain: 0.25 });
	voice(0, 0.8, { f: [800, 60], gain: 0.1, vib: [6, 40] });
	pop(0.8, 0.2);
}

/** Small UI blips: tools, labels, help, zoom. Random little chirps. */
export function blipSound(up = true) {
	if (!ready()) return;
	const f = jit(up ? 900 : 600, 0.1);
	pick([
		() => voice(0, 0.07, { type: 'triangle', f: up ? [f, f * 1.5] : [f * 1.5, f], gain: 0.08, attack: 0.003 }),
		() => voice(0, 0.08, { f, gain: 0.08, fm: [pick([1.5, 2.7, 3.3]), 2], attack: 0.003 }),
		() => squeak(0, f, 0.04)
	])();
}

/** Sound switched on: a tiny "hello!". */
export function helloSound() {
	if (!ready()) return;
	quack(0, 350, 0.1, 0.1);
	quack(0.12, 500, 0.18, 0.1);
}
