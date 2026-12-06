<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { fly } from 'svelte/transition';
	import {
		CELL_W,
		D,
		DISK_COLORS,
		FRAME_CENTER,
		MAX_P,
		PLACE,
		cellH,
		fmt,
		parseProblem,
		placeName,
		slot,
		solved,
		value,
		type Problem
	} from '../lib/disks';
	import {
		blipSound,
		clearSound,
		explodeSound,
		flipSound,
		gatherSound,
		helloSound,
		landSound,
		newProblemSound,
		nopeSound,
		pickUpSound,
		putSound,
		readySound,
		resetSound,
		setSound,
		takeSound,
		trashSound,
		undoSound,
		unlockAudio
	} from '../lib/sound';

	const STORE = 'place-value-board-v1';
	const TAP_SLOP = 8;
	const BADGE_W = 30;

	let prob = $state<Problem | null>(null);
	let input = $state('');
	let showLabels = $state(false);
	// hard mode: no automatic trades and no trimming. Every pile you move has to be the right size.
	let hard = $state(false);
	let showHelp = $state(false);
	let soundOn = $state(true);
	$effect(() => setSound(soundOn));
	// the answer card stays face down until the disks show the answer and it is tapped
	let revealed = $state(false);
	const EXAMPLES: [string, string][] = [
		['357', 'just build a number'],
		['246 + 178', 'addition (trade 10 ones for a ten)'],
		['125 + 250 + 75', 'up to 4 numbers'],
		['425 − 178', 'subtraction: take away (break a ten into ones)'],
		['1000 − 1', 'subtracting across zeros'],
		['23 × 4', 'multiplication as equal rows'],
		['96 ÷ 4', 'division: share into equal groups'],
		['100 ÷ 3', 'division with a remainder']
	];
	let error = $state('');
	let toast = $state('');
	let toastTimer: ReturnType<typeof setTimeout>;
	let zoom = $state(1);
	// screen-pixel offset of the board, set by two-finger panning
	let panX = $state(0);
	let panY = $state(0);
	const ZOOMS = [0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
	type Tool = 'move' | 'pen' | 'eraser';
	type Stroke = { id: number; pts: number[] }; // flat [x0, y0, x1, y1, ...] in board units
	let tool = $state<Tool>('move');
	let strokes = $state<Stroke[]>([]);
	const inking = new Map<number, Stroke | null>();
	let pencilSeen = $state(false);
	const INK = '#e63946';
	const INK_W = 6;
	const ERASE_R = 18;
	let loaded = false;
	let nextId = 1;

	let board: HTMLDivElement;
	let mat = $state<HTMLDivElement>();
	let inputEl: HTMLInputElement;

	// undo
	let history: string[] = [];
	let undoCount = $state(0);

	// dragging a pile (or the end of one)
	type Drag = {
		pid: number;
		r: number;
		p: number;
		from: number;
		k: number;
		sx: number;
		sy: number;
		ox: number;
		oy: number;
		moved: boolean;
	};
	let drag: Drag | null = null;
	let lifted = $state<{ r: number; p: number; from: number } | null>(null);
	let ghost = $state<{ p: number; k: number; x: number; y: number } | null>(null);
	type Hover = { r: number; p: number; ok: boolean } | 'trash' | null;
	let hover = $state<Hover>(null);

	// animations
	let busy = false;
	let merging = $state<{ r: number; p: number } | null>(null);
	let fresh = $state<{ r: number; p: number; n: number; key: number } | null>(null);
	let popping = $state<{ r: number; p: number; i: number } | null>(null);
	type Flyer = {
		id: number;
		p: number;
		x0: number;
		y0: number;
		x1: number;
		y1: number;
		delay: number;
		dur?: number;
		straight?: boolean; // no arc (used for disks sucking together)
		s1?: number; // end scale, relative to the disk size
	};
	let flyers = $state<Flyer[]>([]);
	const FLY_MS = 700; // a disk flying to its new place
	const GATHER_MS = 850; // ten disks pulling together
	const POP_MS = 280; // a disk swelling before it bursts
	const STAGGER = 50; // between the ten burst pieces

	const answer = $derived(prob ? solved(prob) : null);
	// if the disks stop showing the answer (undo, more moves), turn the card back over
	$effect(() => {
		if (!answer) revealed = false;
	});
	// a little shimmer the moment the disks show the answer (the card can be flipped now)
	let hadAnswer = false;
	$effect(() => {
		const a = !!answer;
		if (a && !hadAnswer && loaded) readySound();
		hadAnswer = a;
	});

	function flip() {
		unlockAudio();
		if (revealed) return;
		if (!answer) {
			nopeSound();
			say('Solve it with the disks first, then flip the card!');
			return;
		}
		revealed = true;
		flipSound();
	}
	const cols = $derived(prob ? Array.from({ length: prob.maxP + 1 }, (_, i) => prob!.maxP - i) : []);

	onMount(() => {
		try {
			const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
			if (saved) {
				prob = saved.prob ?? null;
				zoom = saved.zoom ?? 1;
				panX = saved.panX ?? 0;
				panY = saved.panY ?? 0;
				strokes = saved.strokes ?? [];
				input = saved.input ?? '';
				soundOn = saved.soundOn ?? true;
				hard = saved.hard ?? false;
				nextId = Math.max(0, ...strokes.map((s) => s.id)) + 1;
				hadAnswer = !!(prob && solved(prob)); // no shimmer for a board that was already solved
			}
		} catch {}
		loaded = true;
	});

	$effect(() => {
		const data = JSON.stringify({ prob, showLabels, zoom, panX, panY, strokes, input, soundOn, hard });
		if (!loaded) return;
		try {
			localStorage.setItem(STORE, data);
		} catch {}
	});

	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

	function say(msg: string) {
		toast = msg;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = ''), 2600);
	}

	async function build(e?: Event, sound = true) {
		e?.preventDefault();
		const r = parseProblem(input);
		if ('error' in r) {
			nopeSound();
			error = r.error;
			return;
		}
		error = '';
		if (sound) newProblemSound();
		prob = r;
		history = [];
		undoCount = 0;
		revealed = false;
		strokes = [];
		merging = fresh = popping = null;
		busy = false;
		inputEl.blur(); // hide the iPad keyboard
		await tick();
		fit();
	}

	function quick(f: string) {
		input = f;
		build();
	}

	const rand = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
	/** Does a + b need a trade in some place (or a − b a break)? */
	const regroups = (a: number, b: number, op: '+' | '−') =>
		[0, 1, 2].some((p) => {
			const x = Math.floor(a / 10 ** p) % 10,
				y = Math.floor(b / 10 ** p) % 10;
			return op === '+' ? x + y > 9 : x < y;
		});

	/** A fresh 3-digit addition or subtraction problem that needs at least one trade. */
	function randomProblem(op: '+' | '−') {
		let text = '';
		for (let tries = 0; tries < 200; tries++) {
			let a: number, b: number;
			if (op === '+') {
				a = rand(100, 899);
				b = rand(100, 999 - a);
			} else {
				a = rand(200, 999);
				b = rand(100, a - 1);
			}
			text = `${a} ${op} ${b}`;
			if (regroups(a, b, op) && text !== prob?.text) break;
		}
		quick(text);
	}

	function reset() {
		if (!prob) return;
		input = prob.text;
		resetSound();
		build(undefined, false);
	}

	/** Zoom so the whole mat fits on screen. */
	function fit() {
		if (!mat || !board) return;
		const bw = board.clientWidth - 150;
		const bh = board.clientHeight - 90;
		const z = Math.min(bw / mat.offsetWidth, bh / mat.offsetHeight);
		zoom = Math.max(0.35, Math.min(1.3, Math.floor(z * 100) / 100));
		panX = panY = 0;
	}

	/** Zoom buttons: step through ZOOMS, keeping what's on screen roughly in place. */
	function setZoom(dir: number) {
		const z =
			dir > 0
				? (ZOOMS.find((z) => z > zoom + 1e-6) ?? zoom)
				: ([...ZOOMS].reverse().find((z) => z < zoom - 1e-6) ?? zoom);
		panX *= z / zoom;
		panY *= z / zoom;
		zoom = z;
	}

	/** The world is panned, then scaled around the top center of the board. */
	function toWorld(e: { clientX: number; clientY: number }) {
		const r = board.getBoundingClientRect();
		const cx = r.width / 2;
		return { x: cx + (e.clientX - r.left - cx - panX) / zoom, y: (e.clientY - r.top - panY) / zoom };
	}

	// ---------- two-finger pinch to zoom / drag to pan ----------
	// Touch pointers currently down on the board, and the pinch in progress (if any).
	const touches = new Map<number, { x: number; y: number }>();
	let pinch = $state<{ a: number; b: number; d0: number; z0: number; w: { x: number; y: number } } | null>(null);
	const PINCH_MIN = 0.3,
		PINCH_MAX = 2.5;

	/** Called (capture phase) for every touch that lands on the board. Returns true if it was taken for a pinch. */
	function pinchDown(e: PointerEvent) {
		if (e.pointerType !== 'touch') return false;
		touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pinch) return true; // a third finger: ignore it
		if (touches.size !== 2) return false;
		const other = [...touches.keys()].find((id) => id !== e.pointerId)!;
		// Cancel whatever the first finger had started.
		if (drag && drag.pid === other) {
			drag = null;
			lifted = null;
			ghost = null;
			hover = null;
		}
		if (inking.has(other)) {
			const st = inking.get(other);
			inking.delete(other);
			if (st) strokes = strokes.filter((s) => s.id !== st.id);
		}
		const A = touches.get(other)!,
			B = touches.get(e.pointerId)!;
		pinch = {
			a: other,
			b: e.pointerId,
			d0: Math.max(1, Math.hypot(A.x - B.x, A.y - B.y)),
			z0: zoom,
			w: toWorld({ clientX: (A.x + B.x) / 2, clientY: (A.y + B.y) / 2 })
		};
		try {
			board.setPointerCapture(e.pointerId);
		} catch {}
		return true;
	}
	/** Returns true if this pointer belongs to the pinch (so nothing else should handle it). */
	function pinchMove(e: PointerEvent) {
		if (!touches.has(e.pointerId)) return false;
		touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (!pinch) return false;
		if (e.pointerId !== pinch.a && e.pointerId !== pinch.b) return true;
		const A = touches.get(pinch.a)!,
			B = touches.get(pinch.b)!;
		const r = board.getBoundingClientRect();
		const z = Math.min(PINCH_MAX, Math.max(PINCH_MIN, (pinch.z0 * Math.hypot(A.x - B.x, A.y - B.y)) / pinch.d0));
		const cx = r.width / 2;
		// keep the point that started under the fingers under the fingers
		zoom = z;
		panX = (A.x + B.x) / 2 - r.left - cx - z * (pinch.w.x - cx);
		panY = (A.y + B.y) / 2 - r.top - z * pinch.w.y;
		return true;
	}
	function pinchUp(e: PointerEvent) {
		if (!touches.delete(e.pointerId)) return false;
		if (!pinch) return false;
		if (e.pointerId === pinch.a || e.pointerId === pinch.b) pinch = null;
		return true;
	}
	function winMove(e: PointerEvent) {
		if (pinchMove(e)) return;
		if (inking.has(e.pointerId)) onInkMove(e);
		else onMove(e);
	}
	function winUp(e: PointerEvent) {
		if (pinchUp(e)) return;
		if (inking.has(e.pointerId)) onInkUp(e);
		else onUp(e);
	}

	function snapshot() {
		if (!prob) return;
		history.push(JSON.stringify({ rows: $state.snapshot(prob.rows), maxP: prob.maxP }));
		if (history.length > 80) history.shift();
		undoCount = history.length;
	}
	function undo() {
		if (!prob || busy || !history.length) return;
		const s = JSON.parse(history.pop()!);
		prob.rows = s.rows;
		prob.maxP = s.maxP;
		undoCount = history.length;
		fresh = null;
		undoSound();
	}

	// ---------- positions in screen space (for flying disks) ----------
	function cellEl(r: number, p: number) {
		return board.querySelector<HTMLElement>(`[data-cell="${r}-${p}"]`);
	}
	function slotScreen(r: number, p: number, i: number) {
		const rc = cellEl(r, p)!.getBoundingClientRect();
		const s = slot(i);
		return { x: rc.left + s.x * zoom, y: rc.top + s.y * zoom };
	}
	function frameScreen(r: number, p: number) {
		const rc = cellEl(r, p)!.getBoundingClientRect();
		return { x: rc.left + (FRAME_CENTER.x - D / 2) * zoom, y: rc.top + (FRAME_CENTER.y - D / 2) * zoom };
	}

	async function flyAll(list: Omit<Flyer, 'id'>[]) {
		const items = list.map((f) => ({ ...f, id: nextId++ }));
		flyers = [...flyers, ...items];
		const longest = Math.max(...items.map((f) => f.delay + (f.dur ?? FLY_MS)));
		await sleep(longest);
		const ids = new Set(items.map((f) => f.id));
		flyers = flyers.filter((f) => !ids.has(f.id));
	}
	function flyer(el: HTMLElement, f: Flyer) {
		const at = (x: number, y: number, s: number) => ({ transform: `translate(${x}px, ${y}px) scale(${zoom * s})` });
		const s1 = f.s1 ?? 1;
		// scale around the disk's center, not its corner
		const c = (s: number) => (D * zoom * (1 - s)) / 2;
		const frames = f.straight
			? [
					{ ...at(f.x0, f.y0, 1), offset: 0 },
					{ ...at(f.x0 + c(1.12), f.y0 + c(1.12), 1.12), offset: 0.25 },
					{ ...at(f.x1 + c(s1), f.y1 + c(s1), s1), opacity: 0.35, offset: 1 }
				]
			: [
					at(f.x0, f.y0, 1),
					{ ...at((f.x0 + f.x1) / 2 + c(1.2), Math.min(f.y0, f.y1) - 50 * zoom + c(1.2), 1.2), offset: 0.5 },
					at(f.x1, f.y1, 1)
				];
		el.animate(frames, {
			duration: f.dur ?? FLY_MS,
			delay: f.delay,
			easing: f.straight ? 'ease-in' : 'ease-in-out',
			fill: 'both'
		});
	}

	// ---------- trading ----------
	/** Ten of a kind in one pile -> one disk of the next place, as many times as needed. */
	async function combine(r: number, p: number) {
		if (!prob) return;
		busy = true;
		const row = prob.rows[r];
		let q = p;
		while (q < MAX_P && row.counts[q] >= 10) {
			merging = { r, p: q };
			gatherSound(GATHER_MS / 1000);
			await sleep(GATHER_MS);
			const from = frameScreen(r, q);
			row.counts[q] -= 10;
			merging = null;
			if (q + 1 > prob.maxP) prob.maxP = q + 1;
			await tick();
			const to = slotScreen(r, q + 1, row.counts[q + 1]);
			await flyAll([{ p: q + 1, x0: from.x, y0: from.y, x1: to.x, y1: to.y, delay: 0 }]);
			landSound();
			row.counts[q + 1] += 1;
			fresh = { r, p: q + 1, n: 1, key: nextId++ };
			if (row.counts[q] < 10) q++; // the new disk may complete a ten in the next place
			await sleep(250);
		}
		busy = false;
	}

	/**
	 * A dragged bunch of disks dropped into the next column up: every ten of them
	 * squeeze together into one disk of that place. Leftovers stay where they were.
	 */
	async function compress(d: Drag, g: { x: number; y: number }, r2: number, groups: number) {
		if (!prob) return;
		busy = true;
		const src = prob.rows[d.r];
		const dest = prob.rows[r2];
		const q = d.p + 1;
		src.counts[d.p] -= groups * 10;
		const s0 = slot(0);
		const pos = (j: number) => {
			const s = slot(j);
			return { x: g.x + (s.x - s0.x) * zoom, y: g.y + (s.y - s0.y) * zoom };
		};
		// each group of ten pulls into the middle of its ten-frame
		const centers = Array.from({ length: groups }, (_, gi) => {
			const a = pos(gi * 10 + 2),
				b = pos(gi * 10 + 7);
			return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		});
		const pull = centers.flatMap((c, gi) =>
			Array.from({ length: 10 }, (_, j) => {
				const s = pos(gi * 10 + j);
				return { p: d.p, x0: s.x, y0: s.y, x1: c.x, y1: c.y, delay: 0, dur: GATHER_MS, straight: true, s1: 0.8 };
			})
		);
		gatherSound(GATHER_MS / 1000);
		await flyAll(pull);
		if (q > prob.maxP) prob.maxP = q;
		await tick();
		const had = dest.counts[q];
		const fly2 = centers.map((c, gi) => {
			const to = slotScreen(r2, q, had + gi);
			return { p: q, x0: c.x, y0: c.y, x1: to.x, y1: to.y, delay: gi * 120 };
		});
		await flyAll(fly2);
		landSound();
		dest.counts[q] += groups;
		fresh = { r: r2, p: q, n: groups, key: nextId++ };
		busy = false;
		if (!hard && had > 0 && dest.counts[q] >= 10 && q < MAX_P) {
			await sleep(250);
			await combine(r2, q);
		}
	}

	/** One disk -> ten disks of the next place down. */
	async function explode(r: number, p: number, i: number) {
		if (!prob || busy) return;
		const row = prob.rows[r];
		if (row.kind === 'take') return;
		if (p === 0) {
			nopeSound();
			say("A one can't be broken into anything smaller");
			return;
		}
		busy = true;
		snapshot();
		popping = { r, p, i };
		explodeSound(Array.from({ length: 10 }, (_, j) => (POP_MS + j * STAGGER + FLY_MS) / 1000));
		await sleep(POP_MS);
		const from = slotScreen(r, p, i);
		row.counts[p] -= 1;
		popping = null;
		await tick();
		const base = row.counts[p - 1];
		const list = Array.from({ length: 10 }, (_, j) => {
			const to = slotScreen(r, p - 1, base + j);
			return { p: p - 1, x0: from.x, y0: from.y, x1: to.x, y1: to.y, delay: j * STAGGER };
		});
		await flyAll(list);
		row.counts[p - 1] += 10;
		fresh = { r, p: p - 1, n: 10, key: nextId++ };
		busy = false;
	}

	/** Dragged disks dropped one column down: each bursts into ten where it was dropped. */
	async function breakInto(d: Drag, g: { x: number; y: number }, r2: number) {
		if (!prob) return;
		busy = true;
		const src = prob.rows[d.r];
		const dest = prob.rows[r2];
		const q = d.p - 1;
		src.counts[d.p] -= d.k;
		const s0 = slot(0);
		const starts = Array.from({ length: d.k }, (_, j) => {
			const s = slot(j);
			return { x: g.x + (s.x - s0.x) * zoom, y: g.y + (s.y - s0.y) * zoom };
		});
		// swell in place where they were dropped
		explodeSound(Array.from({ length: 10 }, (_, j) => (POP_MS + j * STAGGER + FLY_MS) / 1000));
		await flyAll(
			starts.map((s) => ({ p: d.p, x0: s.x, y0: s.y, x1: s.x, y1: s.y, delay: 0, dur: POP_MS, straight: true, s1: 1.4 }))
		);
		const base = dest.counts[q];
		const list = starts.flatMap((s, di) =>
			Array.from({ length: 10 }, (_, j) => {
				const to = slotScreen(r2, q, base + di * 10 + j);
				return { p: q, x0: s.x, y0: s.y, x1: to.x, y1: to.y, delay: j * STAGGER + di * 80 };
			})
		);
		await flyAll(list);
		dest.counts[q] += d.k * 10;
		fresh = { r: r2, p: q, n: d.k * 10, key: nextId++ };
		busy = false;
	}

	// ---------- dragging ----------
	function onDiskDown(e: PointerEvent, r: number, p: number, i: number) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		e.preventDefault();
		e.stopPropagation();
		unlockAudio();
		if (busy || drag || !prob) return;
		const el = e.currentTarget as HTMLElement;
		try {
			el.setPointerCapture(e.pointerId);
		} catch {}
		const rc = el.getBoundingClientRect();
		drag = {
			pid: e.pointerId,
			r,
			p,
			from: i,
			k: prob.rows[r].counts[p] - i,
			sx: e.clientX,
			sy: e.clientY,
			ox: e.clientX - rc.left,
			oy: e.clientY - rc.top,
			moved: false
		};
	}

	function onMove(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.pid) return;
		if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < TAP_SLOP) return;
		if (!drag.moved) {
			drag.moved = true;
			lifted = { r: drag.r, p: drag.p, from: drag.from };
			fresh = null;
			pickUpSound(drag.k);
		}
		ghost = { p: drag.p, k: drag.k, x: e.clientX - drag.ox, y: e.clientY - drag.oy };
		hover = hitTest(e);
	}

	function hitTest(e: PointerEvent): Hover {
		if (!drag) return null;
		for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
			if ((el as HTMLElement).classList?.contains('trash')) return 'trash';
			const c = (el as HTMLElement).closest?.('[data-cell]');
			if (c) {
				const [r, p] = c.getAttribute('data-cell')!.split('-').map(Number);
				const notTake = prob?.rows[r].kind !== 'take';
				const up = p === drag.p + 1 && (hard ? drag.k === 10 : drag.k >= 10) && notTake;
				const down = p === drag.p - 1 && notTake;
				return { r, p, ok: (p === drag.p && r !== drag.r) || up || down };
			}
		}
		return null;
	}

	function onUp(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.pid) return;
		const d = drag;
		const target = d.moved ? hitTest(e) : null;
		const g = ghost ? { x: ghost.x, y: ghost.y } : null;
		drag = null;
		lifted = null;
		ghost = null;
		hover = null;
		if (!d.moved) {
			if (e.type === 'pointerup') explode(d.r, d.p, d.from);
			return;
		}
		drop(d, target, g);
	}

	function drop(d: Drag, t: Hover, g: { x: number; y: number } | null) {
		if (!prob || !t) return;
		const src = prob.rows[d.r];
		if (t === 'trash') {
			snapshot();
			src.counts[d.p] -= d.k;
			trashSound();
			return;
		}
		if (t.r === d.r && t.p === d.p) return;
		// into the next column up: ten of them squeeze into one
		if (t.p === d.p + 1 && d.p < MAX_P && g) {
			const name = PLACE[d.p].toLowerCase();
			if (prob.rows[t.r].kind === 'take') {
				nopeSound();
				say(`Trade them in a row above first, then take away`);
				return;
			}
			if (hard && d.k !== 10) {
				nopeSound();
				say(`Hard mode: grab exactly 10 ${name} to make a ${placeName(d.p + 1, 1)}. You grabbed ${d.k}`);
				return;
			}
			const groups = Math.floor(d.k / 10);
			if (!groups) {
				nopeSound();
				say(`It takes 10 ${name} to make a ${placeName(d.p + 1, 1)}. You have ${d.k}`);
				return;
			}
			const left = d.k - groups * 10;
			if (left) say(`${left} ${placeName(d.p, left)} left over stay in the ${name} column`);
			snapshot();
			compress(d, g, t.r, groups);
			return;
		}
		// into the next column down: each disk breaks into ten
		if (t.p === d.p - 1 && g) {
			if (prob.rows[t.r].kind === 'take') {
				nopeSound();
				say(`Break it apart in a row above first, then take away`);
				return;
			}
			snapshot();
			breakInto(d, g, t.r);
			return;
		}
		if (t.p !== d.p) {
			nopeSound();
			say(`${PLACE[d.p]} go in the ${PLACE[d.p].toLowerCase()} column`);
			return;
		}
		const dest = prob.rows[t.r];
		let k = d.k;
		if (dest.kind === 'take') {
			const room = dest.target![d.p] - dest.counts[d.p];
			if (room <= 0) {
				nopeSound();
				say(`You've already taken away enough ${PLACE[d.p].toLowerCase()}`);
				return;
			}
			if (k > room && hard) {
				nopeSound();
				say(`Hard mode: take away exactly what you need. Only ${room} more ${placeName(d.p, room)}, but you grabbed ${k}`);
				return;
			}
			if (k > room) {
				k = room;
				say(`Only ${room} more ${placeName(d.p, room)} to take away. The rest stay put`);
			}
		}
		snapshot();
		const had = dest.counts[d.p];
		src.counts[d.p] -= k;
		dest.counts[d.p] += k;
		fresh = { r: t.r, p: d.p, n: k, key: nextId++ };
		if (dest.kind === 'take') takeSound(k);
		else putSound(k);
		// joining a pile that now has ten or more -> trade for one of the next place
		if (!hard && dest.kind !== 'take' && had > 0 && dest.counts[d.p] >= 10 && d.p < MAX_P) combine(t.r, d.p);
	}

	function clearBoard() {
		if ((prob || strokes.length) && confirm('Clear everything?')) {
			clearSound();
			prob = null;
			strokes = [];
			history = [];
			undoCount = 0;
		}
	}

	// ---------- ink (same as the fractions / percentages apps) ----------
	function onInkDown(e: PointerEvent) {
		if ((e.target as Element).closest?.('.palette, button')) return;
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		if (pinchDown(e)) {
			e.preventDefault();
			e.stopPropagation();
			return;
		}
		if (e.pointerType === 'pen') pencilSeen = true;
		const inks = e.pointerType === 'pen' || (tool !== 'move' && !(e.pointerType === 'touch' && pencilSeen));
		if (!inks) return;
		e.preventDefault();
		e.stopPropagation();
		board.setPointerCapture(e.pointerId);
		const w = toWorld(e);
		if (tool === 'eraser') {
			erase(w.x, w.y);
			inking.set(e.pointerId, null);
			return;
		}
		strokes.push({ id: nextId++, pts: [w.x, w.y, w.x + 0.1, w.y] });
		inking.set(e.pointerId, strokes[strokes.length - 1]);
	}
	function onInkMove(e: PointerEvent) {
		if (!inking.has(e.pointerId)) return;
		const st = inking.get(e.pointerId);
		const w = toWorld(e);
		if (!st) return erase(w.x, w.y);
		const n = st.pts.length;
		if (Math.hypot(w.x - st.pts[n - 2], w.y - st.pts[n - 1]) < 2 / zoom) return;
		st.pts.push(w.x, w.y);
	}
	function onInkUp(e: PointerEvent) {
		inking.delete(e.pointerId);
	}
	function erase(x: number, y: number) {
		const r = ERASE_R / zoom;
		const hit = (st: Stroke) => {
			for (let i = 0; i < st.pts.length; i += 2)
				if (Math.hypot(st.pts[i] - x, st.pts[i + 1] - y) < r) return true;
			return false;
		};
		if (strokes.some(hit)) strokes = strokes.filter((st) => !hit(st));
	}
	function inkPath(pts: number[]) {
		let d = `M${pts[0]} ${pts[1]}`;
		for (let i = 2; i < pts.length - 2; i += 2) {
			const mx = (pts[i] + pts[i + 2]) / 2,
				my = (pts[i + 1] + pts[i + 3]) / 2;
			d += ` Q${pts[i]} ${pts[i + 1]} ${mx} ${my}`;
		}
		return d + ` L${pts[pts.length - 2]} ${pts[pts.length - 1]}`;
	}

	const diskLabel = (p: number) => fmt(10 ** p);
	const range = (n: number) => Array.from({ length: Math.max(0, n) }, (_, i) => i);
	function rowValueText(r: number) {
		const row = prob!.rows[r];
		const v = value(row.counts);
		if (row.kind === 'take') return `${fmt(v)} of ${row.label}`;
		return fmt(v);
	}
</script>

{#snippet disk(p: number)}
	<span class="face" style:--fill={DISK_COLORS[p].fill} style:--edge={DISK_COLORS[p].edge} data-len={diskLabel(p).length}
		>{diskLabel(p)}</span
	>
{/snippet}

<svelte:window
	onpointermove={winMove}
	onpointerup={winUp}
	onpointercancel={winUp}
/>

<div class="app">
	<header>
		<form class="entry" onsubmit={build}>
			<input
				bind:this={inputEl}
				bind:value={input}
				oninput={() => (error = '')}
				placeholder="246 + 178"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				enterkeyhint="go"
				aria-label="Problem"
			/>
			<button class="add" type="submit">Make it!</button>
		</form>

		<div class="quick">
			<div class="chips">
				<button type="button" onclick={() => randomProblem('+')} aria-label="New addition problem">🎲 +</button>
				<button type="button" onclick={() => randomProblem('−')} aria-label="New subtraction problem">🎲 −</button>
			</div>
			<button type="button" class="help" class:active={showHelp} onclick={() => { showHelp = !showHelp; blipSound(showHelp); }} aria-label="What can I type?">?</button>
		</div>

		<div class="right">
			<button type="button" class="ghostbtn" onclick={undo} disabled={!undoCount}>↶ Undo</button>
			<button type="button" class="ghostbtn" onclick={reset} disabled={!prob}>↺ Reset</button>
			<div class="zoom" role="group" aria-label="Zoom">
				<button type="button" onclick={() => { setZoom(-1); blipSound(false); }} disabled={zoom <= ZOOMS[0]} aria-label="Zoom out">−</button>
				<button type="button" class="pct" onclick={fit} aria-label="Fit to screen">{Math.round(zoom * 100)}%</button>
				<button type="button" onclick={() => { setZoom(1); blipSound(true); }} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} aria-label="Zoom in">+</button>
			</div>
			<button type="button" class="toggle" class:active={soundOn} onclick={() => { soundOn = !soundOn; unlockAudio(); if (soundOn) helloSound(); }} aria-label="Sound">{soundOn ? '🔊' : '🔇'}</button>
			<button
				type="button"
				class="toggle hard"
				class:active={hard}
				onclick={() => {
					hard = !hard;
					blipSound(hard);
					say(hard ? 'Hard mode: piles only trade when you drag exactly 10 into the next column' : 'Easy mode: piles of 10 trade by themselves');
				}}
				aria-pressed={hard}>{hard ? '🔥 Hard' : 'Hard'}</button
			>
			<button type="button" class="toggle" class:active={showLabels} onclick={() => { showLabels = !showLabels; blipSound(showLabels); }}>Labels</button>
			<button type="button" class="ghostbtn" onclick={clearBoard}>Clear</button>
		</div>
		{#if error}<div class="error">{error}</div>{/if}
		{#if showHelp}
			<div class="helpbox" transition:fly={{ y: -10, duration: 140 }}>
				<div class="helphead">Things you can type <span>(tap one to try it)</span></div>
				<div class="examples">
					{#each EXAMPLES as [ex, what]}
						<button type="button" onclick={() => { quick(ex); showHelp = false; }}>
							<b>{ex}</b><span>{what}</span>
						</button>
					{/each}
				</div>
				<div class="howto">
					<b>Drag</b> a disk to move it plus every disk after it in the pile (grab the first disk to take the whole pile).<br />
					Drop a pile <b>onto another pile</b>: ten of a kind trade for one of the next place.<br />
					Or drag <b>ten</b> disks <b>into the next column up</b> and they squeeze into one.<br />
					Drag a disk <b>into the next column down</b> (or just tap it) to break it into ten.<br />
					<b>Tap</b> a disk to break it into ten of the next place down. Drag to 🗑️ to take disks away.
					<b>Hard</b> mode: nothing trades by itself. Grab <b>exactly 10</b> to trade up, and take away exactly what you need.
				</div>
			</div>
		{/if}
	</header>

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="board" bind:this={board} onpointerdowncapture={onInkDown}>
		{#if !prob}
			<div class="empty">
				<div>
					Tap <b>🎲 +</b> or <b>🎲 −</b> for a new problem, or type one like <b>23 × 4</b> and tap <b>Make it!</b><br />
					Drag ten disks up a column to make one · tap a disk to break it into ten<br />
					Tap <b>?</b> for more
				</div>
			</div>
		{/if}

		<div class="world" class:pinching={pinch} style:transform="translate({panX}px, {panY}px) scale({zoom})">
			{#if prob}
				<div
					class="mat"
					bind:this={mat}
					style:grid-template-columns="auto repeat({cols.length}, {CELL_W + BADGE_W}px) {showLabels ? 'minmax(110px, auto)' : '0px'}"
				>
					<div class="title">
						{prob.text}{#if prob.op}
							<span class="eq"> = </span><button
								type="button"
								class="card"
								class:ready={!!answer}
								class:flipped={revealed && !!answer}
								onclick={flip}
								aria-label={revealed && answer ? `Answer: ${answer}` : 'Flip to see the answer'}
							>
								<span class="side front">?</span>
								<span class="side back">{revealed && answer ? answer : ''}</span>
							</button>
						{/if}
					</div>

					<div class="corner"></div>
					{#each cols as p (p)}
						<div class="colhead" style:--fill={DISK_COLORS[p].fill}>
							<span class="mini">{@render disk(p)}</span>
							{PLACE[p]}
						</div>
					{/each}
					<div class="corner"></div>

					{#each prob.rows as row, r}
						<div class="rlabel {row.kind}" class:sep={row.kind === 'answer'}>
							{#if row.kind === 'take'}<small>take away</small>{/if}
							<span class="sign">{row.sign}</span>{#if showLabels}{row.label}{/if}
						</div>
						{#each cols as p (p)}
							{@const n = row.counts[p]}
							{@const t = row.target?.[p] ?? 0}
							{@const h = hover && hover !== 'trash' && hover.r === r && hover.p === p ? hover : null}
							<div
								class="cell {row.kind}"
								class:sep={row.kind === 'answer'}
								class:alt={row.kind === 'group' && r % 2 === 0}
								class:hot={h?.ok}
								class:bad={h && !h.ok}
								data-cell="{r}-{p}"
								style:min-height="{cellH(Math.max(n, t))}px"
							>
								{#each range(t) as i}
									{@const s = slot(i)}
									<span class="outline" class:done={i < n} style:left="{s.x}px" style:top="{s.y}px" style:--edge={DISK_COLORS[p].edge}></span>
								{/each}
								{#each range(n) as i (i)}
									{@const s = slot(i)}
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<div
										class="disk"
										class:lifted={lifted && lifted.r === r && lifted.p === p && i >= lifted.from}
										class:gather={merging && merging.r === r && merging.p === p && i < 10}
										class:fresh={fresh && fresh.r === r && fresh.p === p && i >= n - fresh.n}
										class:pop={popping && popping.r === r && popping.p === p && popping.i === i}
										class:taken={row.kind === 'take'}
										style:left="{s.x}px"
										style:top="{s.y}px"
										style:--gx="{FRAME_CENTER.x - s.x - D / 2}px"
										style:--gy="{FRAME_CENTER.y - s.y - D / 2}px"
										onpointerdown={(e) => onDiskDown(e, r, p, i)}
									>
										{@render disk(p)}
									</div>
								{/each}
								{#if showLabels && (n || t)}
									<span class="count" class:over={n >= 10}>{row.kind === 'take' ? `${n}/${t}` : n}</span>
								{/if}
							</div>
						{/each}
						<div class="rvalue" class:sep={row.kind === 'answer'} class:answer={row.kind === 'answer'}>
							{#if showLabels}{rowValueText(r)}{/if}
						</div>
					{/each}
				</div>
			{/if}
			<svg class="ink" aria-hidden="true">
				{#each strokes as st (st.id)}
					<path d={inkPath(st.pts)} stroke={INK} stroke-width={INK_W} />
				{/each}
			</svg>
		</div>

		{#if tool !== 'move' && !pencilSeen}
			<div class="inklayer" class:eraser={tool === 'eraser'}></div>
		{/if}

		<div class="palette" role="radiogroup" aria-label="Tool">
			<button role="radio" aria-checked={tool === 'move'} class:active={tool === 'move'} onclick={() => { tool = 'move'; blipSound(); }} aria-label="Move">✋</button>
			<button role="radio" aria-checked={tool === 'pen'} class:active={tool === 'pen'} onclick={() => { tool = 'pen'; blipSound(); }} aria-label="Pen">
				<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 20l1-5L16 4l4 4L9 19z" fill="#fff" stroke="#2b2d42" stroke-width="2" stroke-linejoin="round"/><path d="M4 20l1-5 4 4z" fill={INK} stroke="#2b2d42" stroke-width="2" stroke-linejoin="round"/></svg>
			</button>
			<button role="radio" aria-checked={tool === 'eraser'} class:active={tool === 'eraser'} onclick={() => { tool = 'eraser'; blipSound(false); }} aria-label="Eraser">
				<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 15l9-9 7 7-6 6H8z" fill="#ffb3c1" stroke="#2b2d42" stroke-width="2" stroke-linejoin="round"/><path d="M3 15l5 4h5" fill="none" stroke="#2b2d42" stroke-width="2"/><line x1="7.5" y1="10.5" x2="14.5" y2="17.5" stroke="#2b2d42" stroke-width="2"/></svg>
			</button>
			{#if strokes.length}
				<button class="wipe" onclick={() => { strokes = []; clearSound(); }} aria-label="Erase all drawing">Wipe</button>
			{/if}
		</div>

		{#if toast}
			<div class="toast" transition:fly={{ y: 16, duration: 160 }}>{toast}</div>
		{/if}

		<div class="trash" class:hot={hover === 'trash'} class:show={!!ghost}>🗑️</div>
	</div>

	{#if ghost}
		<div class="ghost" style:transform="translate({ghost.x}px, {ghost.y}px) scale({zoom})">
			{#each range(ghost.k) as j}
				{@const s = slot(j)}
				<div class="disk" style:left="{s.x - slot(0).x}px" style:top="{s.y - slot(0).y}px">{@render disk(ghost.p)}</div>
			{/each}
			{#if ghost.k > 1}<span class="gcount">{ghost.k}</span>{/if}
		</div>
	{/if}
	{#each flyers as f (f.id)}
		<div class="disk flyer" use:flyer={f}>{@render disk(f.p)}</div>
	{/each}
</div>

<style>
	:global(html, body) {
		margin: 0;
		height: 100%;
		overflow: hidden;
		overscroll-behavior: none;
		background: #fff8ec;
		font-family:
			ui-rounded, 'SF Pro Rounded', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
		color: #2b2d42;
		-webkit-tap-highlight-color: transparent;
	}
	:global(button) {
		font: inherit;
		color: inherit;
		touch-action: manipulation;
		cursor: pointer;
	}
	.app {
		height: 100dvh;
		display: flex;
		flex-direction: column;
	}
	header {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 10px 12px;
		padding: calc(12px + env(safe-area-inset-top)) 16px 12px;
		background: #fff;
		border-bottom: 3px solid #2b2d42;
		position: relative;
		z-index: 10;
	}
	.entry {
		display: flex;
		gap: 10px;
		align-items: center;
		flex: 0 1 auto;
		min-width: 0;
	}
	input {
		width: 230px;
		min-width: 90px;
		flex: 0 1 auto;
		font-size: 26px;
		font-weight: 800;
		text-align: center;
		padding: 8px 12px;
		border: 3px solid #2b2d42;
		border-radius: 14px;
		background: #fff8ec;
		color: inherit;
		outline: none;
	}
	input:focus {
		box-shadow: 0 0 0 4px #ffb70355;
	}
	.add {
		flex: 0 0 auto;
		white-space: nowrap;
		font-size: 22px;
		font-weight: 800;
		padding: 0 14px;
		min-height: 58px;
		border: 3px solid #2b2d42;
		border-radius: 14px;
		background: #ffb703;
		box-shadow: 0 4px 0 #2b2d42;
	}
	.add:active {
		transform: translateY(3px);
		box-shadow: 0 1px 0 #2b2d42;
	}
	/* The quick-pick row must never push the header onto a second line.
	   It takes whatever space is left; chips that don't fit wrap onto a
	   hidden line (so no chip is ever half cut off) and stay reachable via ?. */
	.quick {
		display: flex;
		gap: 4px;
		flex: 1 1 0;
		min-width: 44px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		height: 44px;
		overflow: hidden;
		min-width: 0;
		flex: 0 1 auto;
	}
	/* zero-width first item: even the first chip wraps out of sight (instead of being cut off) when it doesn't fit */
	.chips::before {
		content: '';
		width: 0;
		height: 44px;
		margin-right: -4px;
	}
	.quick .help {
		flex: 0 0 auto;
	}
	.quick button {
		font-size: 17px;
		font-weight: 700;
		min-width: 46px;
		padding: 0 8px;
		min-height: 44px;
		border: 2px solid #2b2d42;
		border-radius: 12px;
		background: #fff8ec;
		white-space: nowrap;
	}
	.quick .help {
		min-width: 44px;
		background: #2b2d42;
		color: #fff;
		font-weight: 900;
	}
	.quick .help.active {
		background: #ffb703;
		color: #2b2d42;
	}
	.helpbox {
		position: absolute;
		right: 16px;
		top: calc(100% + 10px);
		background: #fff;
		border: 3px solid #2b2d42;
		border-radius: 16px;
		padding: 12px;
		box-shadow: 0 10px 24px rgb(0 0 0 / 0.18);
		max-width: min(640px, calc(100vw - 32px));
		z-index: 100001;
	}
	.helphead {
		font-weight: 800;
		font-size: 18px;
		margin: 0 4px 8px;
	}
	.helphead span {
		font-weight: 600;
		opacity: 0.5;
		font-size: 14px;
	}
	.examples {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
		gap: 6px;
	}
	.examples button {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		text-align: left;
		gap: 2px;
		padding: 8px 12px;
		border: 2px solid #2b2d42;
		border-radius: 12px;
		background: #fff8ec;
	}
	.examples b {
		font-size: 18px;
	}
	.examples span {
		font-size: 13px;
		opacity: 0.6;
		font-weight: 600;
	}
	.howto {
		margin: 10px 4px 2px;
		font-size: 15px;
		line-height: 1.6;
	}
	.right {
		margin-left: auto;
		display: flex;
		gap: 8px;
		flex: 0 0 auto;
	}
	.zoom {
		display: flex;
		border: 2px solid #2b2d42;
		border-radius: 12px;
		overflow: hidden;
		background: #fff;
	}
	.zoom button {
		border: 0;
		background: none;
		min-width: 44px;
		min-height: 40px;
		font-size: 24px;
		font-weight: 800;
		line-height: 1;
	}
	.zoom button:disabled,
	.ghostbtn:disabled {
		opacity: 0.3;
	}
	.zoom .pct {
		font-size: 15px;
		min-width: 52px;
		border-left: 2px solid #2b2d42;
		border-right: 2px solid #2b2d42;
	}
	.toggle,
	.ghostbtn {
		font-size: 16px;
		font-weight: 700;
		min-height: 44px;
		padding: 0 14px;
		border: 2px solid #2b2d42;
		border-radius: 12px;
		background: #fff;
		white-space: nowrap;
	}
	.toggle.active {
		background: #80ed99;
	}
	.toggle.hard.active {
		background: #ff8fa3;
	}
	.error {
		position: absolute;
		left: 16px;
		top: 100%;
		margin-top: 8px;
		background: #ff6b6b;
		color: #fff;
		font-weight: 700;
		padding: 8px 14px;
		border-radius: 10px;
		border: 2px solid #2b2d42;
		z-index: 100002;
	}
	.board {
		position: relative;
		flex: 1;
		overflow: hidden;
		touch-action: none;
		background-image: radial-gradient(#2b2d4222 1.5px, transparent 1.5px);
		background-size: 28px 28px;
	}
	.empty {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		text-align: center;
		font-size: 22px;
		line-height: 1.8;
		opacity: 0.55;
		pointer-events: none;
		padding: 20px;
	}
	.world {
		position: absolute;
		inset: 0;
		transform-origin: top center;
		transition: transform 0.18s ease;
		pointer-events: none;
	}
	.world.pinching {
		transition: none;
	}

	/* ---------- the place value mat ---------- */
	.mat {
		position: absolute;
		top: 20px;
		left: 50%;
		translate: -50% 0;
		display: grid;
		background: #fff;
		border: 3px solid #2b2d42;
		border-radius: 18px;
		box-shadow: 0 6px 0 #2b2d4222;
		pointer-events: auto;
		overflow: hidden;
	}
	.title {
		grid-column: 1 / -1;
		text-align: center;
		font-size: 40px;
		font-weight: 900;
		padding: 10px 20px 6px;
		letter-spacing: 0.5px;
	}
	.title .eq {
		opacity: 0.35;
	}
	/* The answer card: face down ("?") until solved, then tap to flip it over. */
	.card {
		display: inline-grid;
		vertical-align: middle;
		min-width: 110px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: inherit;
		perspective: 600px;
		cursor: pointer;
		touch-action: manipulation;
	}
	.card .side {
		grid-area: 1 / 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 2px 14px;
		border: 3px solid #2b2d42;
		border-radius: 12px;
		backface-visibility: hidden;
		-webkit-backface-visibility: hidden;
		transition: transform 0.6s cubic-bezier(0.3, 1.4, 0.5, 1);
	}
	.card .front {
		background: #eee;
		border-style: dashed;
		color: #2b2d4255;
	}
	.card .back {
		background: #80ed99;
		transform: rotateY(180deg);
	}
	.card.ready .front {
		background: #ffd166;
		border-style: solid;
		color: #2b2d42;
		box-shadow: 0 4px 0 #2b2d42;
		animation: wiggle 1.6s ease-in-out infinite;
	}
	.card.flipped .front {
		transform: rotateY(-180deg);
		animation: none;
	}
	.card.flipped .back {
		transform: rotateY(0deg);
	}
	@keyframes wiggle {
		0%,
		70%,
		100% {
			rotate: 0deg;
			scale: 1;
		}
		78% {
			rotate: -5deg;
			scale: 1.08;
		}
		86% {
			rotate: 5deg;
			scale: 1.08;
		}
		94% {
			rotate: -2deg;
		}
	}
	.colhead {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		font-weight: 800;
		font-size: 18px;
		padding: 8px 4px;
		background: color-mix(in srgb, var(--fill) 35%, #fff);
		border-top: 3px solid #2b2d42;
		border-left: 3px solid #2b2d42;
	}
	.colhead .mini {
		display: inline-block;
		width: 30px;
		height: 30px;
	}
	.colhead .mini :global(.face) {
		font-size: 9px;
		border-width: 2px;
	}
	.corner {
		border-top: 3px solid #2b2d42;
	}
	.rlabel {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		justify-content: center;
		padding: 0 16px 0 40px;
		font-size: 30px;
		font-weight: 900;
		border-top: 2px solid #2b2d4233;
		white-space: nowrap;
		min-width: 70px;
	}
	.rlabel.group {
		font-size: 20px;
	}
	.rlabel small {
		font-size: 14px;
		font-weight: 700;
		opacity: 0.6;
	}
	.rlabel .sign {
		position: absolute;
		left: 12px;
		top: 50%;
		translate: 0 -50%;
		opacity: 0.6;
	}
	.rvalue {
		display: flex;
		align-items: center;
		padding: 0 14px;
		font-size: 22px;
		font-weight: 800;
		color: #2b2d42aa;
		border-top: 2px solid #2b2d4233;
		border-left: 3px solid #2b2d42;
		white-space: nowrap;
		overflow: hidden;
	}
	.sep {
		border-top: 5px solid #2b2d42 !important;
	}
	.cell {
		position: relative;
		border-top: 2px solid #2b2d4233;
		border-left: 3px solid #2b2d42;
		transition: background 0.12s;
	}
	.cell.answer,
	.rlabel.answer,
	.rvalue.answer {
		background: #fffbe6;
	}
	.cell.take,
	.rlabel.take {
		background: #fff0f2;
	}
	.cell.alt {
		background: #f6f8ff;
	}
	.cell.hot {
		background: #d8f8e1;
		box-shadow: inset 0 0 0 4px #2a9d4f;
	}
	.cell.bad {
		background: #ffe3e3;
		box-shadow: inset 0 0 0 4px #e63946;
	}
	.count {
		position: absolute;
		right: 5px;
		top: 6px;
		font-size: 15px;
		font-weight: 900;
		opacity: 0.45;
	}
	.count.over {
		opacity: 1;
		color: #e63946;
		font-size: 18px;
	}
	.outline {
		position: absolute;
		width: 42px;
		height: 42px;
		box-sizing: border-box;
		border-radius: 50%;
		border: 3px dashed var(--edge);
		opacity: 0.6;
	}
	.outline.done {
		opacity: 0;
	}

	/* ---------- disks ---------- */
	.disk {
		position: absolute;
		width: 42px;
		height: 42px;
		touch-action: none;
		cursor: grab;
		user-select: none;
		-webkit-user-select: none;
	}
	.face {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		box-sizing: border-box;
		border-radius: 50%;
		background:
			radial-gradient(circle at 35% 30%, #fff8 0 18%, transparent 45%),
			var(--fill);
		border: 3px solid var(--edge);
		box-shadow:
			inset 0 -3px 0 #0002,
			0 2px 0 #2b2d4255;
		font-weight: 900;
		font-size: 19px;
		color: #2b2d42;
		line-height: 1;
		letter-spacing: -0.5px;
	}
	.face[data-len='2'] {
		font-size: 17px;
	}
	.face[data-len='3'] {
		font-size: 14px;
	}
	.face[data-len='5'] {
		font-size: 11px;
	}
	.face[data-len='6'] {
		font-size: 9px;
	}
	.disk.lifted {
		opacity: 0.18;
	}
	.disk.taken .face {
		opacity: 0.7;
	}
	.disk.taken::after {
		content: '';
		position: absolute;
		inset: 4px;
		background: linear-gradient(45deg, transparent 44%, #e63946 44% 56%, transparent 56%);
		pointer-events: none;
	}
	.disk.gather {
		animation: gather 0.85s ease-in forwards;
		z-index: 2;
	}
	@keyframes gather {
		0% {
			transform: none;
		}
		35% {
			transform: scale(1.12);
		}
		100% {
			transform: translate(var(--gx), var(--gy)) scale(0.85);
			opacity: 0.25;
		}
	}
	.disk.fresh {
		animation: fresh 0.8s ease;
	}
	@keyframes fresh {
		0% {
			transform: scale(0.3);
		}
		60% {
			transform: scale(1.18);
		}
		100% {
			transform: scale(1);
		}
	}
	.disk.pop {
		animation: pop 0.28s ease-in forwards;
	}
	@keyframes pop {
		to {
			transform: scale(1.4);
			opacity: 0.3;
		}
	}
	.ghost {
		position: fixed;
		left: 0;
		top: 0;
		transform-origin: 0 0;
		pointer-events: none;
		z-index: 200000;
		filter: drop-shadow(0 8px 10px rgb(0 0 0 / 0.25));
	}
	.gcount {
		position: absolute;
		left: -14px;
		top: -14px;
		background: #2b2d42;
		color: #fff;
		font-weight: 900;
		font-size: 16px;
		border-radius: 999px;
		padding: 2px 8px;
	}
	.flyer {
		position: fixed;
		left: 0;
		top: 0;
		transform-origin: 0 0;
		pointer-events: none;
		z-index: 200000;
	}

	/* ---------- ink + tools ---------- */
	.ink {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
		pointer-events: none;
		z-index: 99998;
		fill: none;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.inklayer {
		position: absolute;
		inset: 0;
		z-index: 99990;
		touch-action: none;
		cursor: crosshair;
	}
	.inklayer.eraser {
		cursor: cell;
	}
	.palette {
		position: absolute;
		left: 12px;
		top: 50%;
		transform: translateY(-50%);
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 5px;
		background: #2b2d42;
		border-radius: 16px;
		z-index: 100000;
		box-shadow: 0 6px 16px rgb(0 0 0 / 0.2);
	}
	.palette button {
		width: 52px;
		height: 52px;
		border: 0;
		border-radius: 12px;
		background: #fff;
		font-size: 24px;
		display: grid;
		place-items: center;
	}
	.palette button.active {
		background: #ffb703;
	}
	.palette .wipe {
		font-size: 13px;
		font-weight: 800;
		height: 40px;
		background: #ffd6d9;
	}
	.toast {
		position: absolute;
		left: 0;
		right: 0;
		bottom: calc(24px + env(safe-area-inset-bottom));
		margin: 0 auto;
		width: fit-content;
		max-width: calc(100% - 200px);
		background: #2b2d42;
		color: #fff;
		font-weight: 800;
		font-size: 18px;
		padding: 10px 18px;
		border-radius: 14px;
		z-index: 100000;
		pointer-events: none;
	}
	.trash {
		position: absolute;
		right: 20px;
		bottom: calc(20px + env(safe-area-inset-bottom));
		width: 84px;
		height: 84px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-size: 38px;
		background: #fff;
		border: 3px dashed #2b2d42;
		opacity: 0;
		transform: scale(0.7);
		transition: all 0.15s;
		pointer-events: none;
		z-index: 99999;
	}
	.trash.show {
		opacity: 0.85;
		transform: scale(1);
		pointer-events: auto;
	}
	.trash.hot {
		background: #ff6b6b;
		transform: scale(1.25);
		opacity: 1;
	}
</style>
