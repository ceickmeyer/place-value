// Place value disks: model, layout and the problem parser.

/** Highest place we show: 10^4 = ten-thousands. */
export const MAX_P = 4;

// Layout of disks inside one cell (board units, before zoom).
export const D = 42; // disk diameter
export const G = 5; // gap between disks
export const P = 10; // cell padding
export const FG = 10; // extra gap between groups of ten
export const PER_ROW = 5;
export const CELL_W = P * 2 + PER_ROW * D + (PER_ROW - 1) * G;

export const PLACE = ['Ones', 'Tens', 'Hundreds', 'Thousands', 'Ten-thousands'];
export const PLACE_1 = ['one', 'ten', 'hundred', 'thousand', 'ten-thousand'];
export const DISK_COLORS = [
	{ fill: '#ffd166', edge: '#b8860b' },
	{ fill: '#4cc9f0', edge: '#1b7fa3' },
	{ fill: '#80ed99', edge: '#2a9d4f' },
	{ fill: '#ff8fa3', edge: '#c9374f' },
	{ fill: '#c8b6ff', edge: '#6b4fd1' }
];

export function placeName(p: number, n: number) {
	return n === 1 ? PLACE_1[p] : PLACE[p].toLowerCase();
}

/** Top-left of the i-th disk in a cell. Disks sit in ten-frames: two rows of five. */
export function slot(i: number) {
	const frame = Math.floor(i / 10);
	const j = i % 10;
	return {
		x: P + (j % PER_ROW) * (D + G),
		y: P + (frame * 2 + Math.floor(j / PER_ROW)) * (D + G) + frame * FG
	};
}

/** Height a cell needs to hold n disks (always room for one full ten-frame). */
export function cellH(n: number) {
	const rows = Math.max(2, Math.ceil(n / PER_ROW));
	const frames = Math.ceil(rows / 2);
	return P * 2 + rows * D + (rows - 1) * G + (frames - 1) * FG;
}

/** Center of the first ten-frame in a cell (where ten disks gather before trading). */
export const FRAME_CENTER = { x: P + 2 * (D + G) + D / 2, y: P + D + G / 2 };

export type RowKind = 'num' | 'answer' | 'take' | 'group';
export type Row = {
	kind: RowKind;
	sign: string; // shown left of the label: '+', '−', '='
	label: string;
	counts: number[]; // counts[p] = number of 10^p disks
	target?: number[]; // take-away rows: how many of each to take
};
export type Op = '+' | '−' | '×' | '÷' | null;
export type Problem = { text: string; op: Op; nums: number[]; rows: Row[]; maxP: number };

export function digits(n: number) {
	const c = Array(MAX_P + 1).fill(0);
	for (let p = 0; p <= MAX_P; p++) c[p] = Math.floor(n / 10 ** p) % 10;
	return c;
}
export const empty = () => Array(MAX_P + 1).fill(0) as number[];
export const value = (c: number[]) => c.reduce((s, n, p) => s + n * 10 ** p, 0);
export const standard = (c: number[]) => c.every((n) => n <= 9);
const topP = (n: number) => Math.max(0, String(Math.max(0, Math.floor(n))).length - 1);
export const fmt = (n: number) => n.toLocaleString('en-US');

const LIMIT = 9999;
const MAX_TOTAL = 10 ** (MAX_P + 1) - 1;

export function parseProblem(raw: string): Problem | { error: string } {
	const s = raw
		.replace(/,/g, '')
		.replace(/[−–—]/g, '-')
		.replace(/[xX*]/g, '×')
		.replace(/\//g, '÷')
		.replace(/\s+/g, '')
		.replace(/=\??$/, '');
	if (!s) return { error: 'Type a number like 246, or a problem like 246 + 178' };
	if (!/^\d+([-+×÷]\d+)*$/.test(s)) return { error: "I can't read that. Try 246 + 178, 425 − 178, 23 × 4 or 96 ÷ 4" };
	const nums = s.split(/[-+×÷]/).map(Number);
	const ops = s.match(/[-+×÷]/g) ?? [];
	if (nums.some((n) => n > LIMIT)) return { error: `Keep numbers up to ${fmt(LIMIT)}` };
	const row = (n: number, sign = '', kind: RowKind = 'num'): Row => ({
		kind,
		sign,
		label: fmt(n),
		counts: digits(n)
	});

	if (ops.length === 0) {
		const [a] = nums;
		return { text: fmt(a), op: null, nums, rows: [row(a)], maxP: topP(a) };
	}
	if (ops.every((o) => o === '+')) {
		if (nums.length > 4) return { error: 'Up to 4 numbers at a time' };
		const sum = nums.reduce((a, b) => a + b, 0);
		const rows = nums.map((n, i) => row(n, i ? '+' : ''));
		rows.push({ kind: 'answer', sign: '=', label: '', counts: empty() });
		return { text: nums.map(fmt).join(' + '), op: '+', nums, rows, maxP: topP(sum) };
	}
	if (ops.length > 1) return { error: 'One step at a time: only + can be chained (like 12 + 34 + 56)' };
	const [a, b] = nums;
	const op = ops[0];
	if (op === '-') {
		if (b > a) return { error: 'The first number needs to be the bigger one' };
		return {
			text: `${fmt(a)} − ${fmt(b)}`,
			op: '−',
			nums,
			rows: [row(a), { kind: 'take', sign: '−', label: fmt(b), counts: empty(), target: digits(b) }],
			maxP: topP(a)
		};
	}
	if (op === '×') {
		const groups = Math.min(a, b);
		const each = Math.max(a, b);
		if (groups > 9) return { error: 'One of the numbers needs to be 9 or less (that many rows)' };
		if (groups < 1) return { error: 'Multiply by at least 1' };
		if (a * b > MAX_TOTAL) return { error: 'That answer is too big for the mat' };
		const rows = Array.from({ length: groups }, (_, i) => row(each, i ? '+' : '', 'num'));
		rows.push({ kind: 'answer', sign: '=', label: '', counts: empty() });
		return { text: `${fmt(a)} × ${fmt(b)}`, op: '×', nums, rows, maxP: topP(a * b) };
	}
	// ÷: share a into b equal groups
	if (b < 1 || b > 9) return { error: 'Divide by 1 to 9 (that many groups)' };
	const rows = [row(a)];
	for (let i = 0; i < b; i++) rows.push({ kind: 'group', sign: '', label: `Group ${i + 1}`, counts: empty() });
	return { text: `${fmt(a)} ÷ ${b}`, op: '÷', nums, rows, maxP: topP(a) };
}

/** The answer, once the disks on the mat show it (all traded into standard form). */
export function solved(pr: Problem): string | null {
	const vals = pr.rows.map((r) => value(r.counts));
	switch (pr.op) {
		case '+':
		case '×': {
			const full = pr.rows.filter((r) => value(r.counts) > 0);
			if (full.length === 1 && standard(full[0].counts)) return fmt(value(full[0].counts));
			if (full.length === 0) return '0';
			return null;
		}
		case '−': {
			const t = pr.rows[1];
			if (t.counts.every((n, p) => n === t.target![p]) && standard(pr.rows[0].counts))
				return fmt(vals[0]);
			return null;
		}
		case '÷': {
			const g = pr.rows.slice(1);
			const each = value(g[0].counts);
			const b = g.length;
			if (vals[0] < b && g.every((r) => value(r.counts) === each && standard(r.counts)))
				return fmt(each) + (vals[0] ? ` R ${vals[0]}` : '');
			return null;
		}
		default:
			return null;
	}
}
