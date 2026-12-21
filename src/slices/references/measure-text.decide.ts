import { PrintedLayout, type TypeStep } from './measure.model.ts';
import { Bounds, Lettering, Reading, mode, type Box, type Plot, type PrintedPage, type TextRun } from './measure.values.ts';

/** 본문 행의 시작점을 8px 안에서 묶고, 폭이 겹치는 들여쓰기를 같은 단으로 돌린다. */
export function columnBoxes(text: Lettering): Bounds[] {
	const body = text.runs.filter(({ role, run }) => role === 'body' && Math.abs(run.angle) < 1);
	const boxes = body.map(({ run }) => run.box).sort((a, b) => a.x - b.x);
	const starts: Box[][] = [];
	for (const box of boxes) {
		const last = starts.at(-1);
		if (last && box.x - (last[0]?.x ?? 0) <= 8) last.push(box);
		else starts.push([box]);
	}
	const clusters = starts.filter((s) => s.length >= 2);
	const columns: Bounds[] = [];
	for (const group of clusters.length ? clusters : starts) {
		const b = Bounds.of(group);
		if (!b) continue;
		const left = columns.at(-1);
		if (left && (b.x < left.right + 12 || b.y >= left.bottom || b.bottom <= left.y)) {
			const merged = Bounds.of([left, b]);
			if (merged) columns[columns.length - 1] = merged;
		} else columns.push(b);
	}
	return columns;
}

/** 제목과 쪽 틀, 차트의 숫자와 큰 수치를 단 격자의 근거에서 뺀다. */
export function textLayout(page: PrintedPage, chart: Plot | null): PrintedLayout {
	const { width, height, texts } = page.sheet;
	const ticks = new Set(chart?.ticks);
	const bottom = texts.filter((r) => !ticks.has(r) && r.box.y + r.box.height / 2 >= height * 0.82);
	const source = bottom.find((r) => /^(?:출처|자료|sources?|notes?)(?:\s|[:：]|$)/i.test(r.text.trim()));
	const number = bottom.filter((r) => /^[-–—]?\s*(?:(?:p(?:age)?\.?)\s*)?\d{1,4}(?:\s*\/\s*\d+)?\s*[-–—]?$/i.test(r.text.trim()))
		.sort((a, b) => b.box.y - a.box.y)[0];
	const bounds = (rows: TextRun[]) => Bounds.of(rows.map((r) => r.box))?.clip(width, height) ?? null;
	const largeNumber = (r: TextRun) => r.size >= 36 && /^[+−-]?[$₩€£]?\s*\d[\d,.\s]*[%×xKMB조억만]?$/iu.test(r.text.trim());
	const candidates = texts.filter((r) =>
		r !== source && r !== number && !ticks.has(r) && !largeNumber(r) && Math.abs(r.angle) < 1);
	const normal = mode(candidates.map((r) => Math.round(r.size)), candidates.map((r) => Array.from(r.text).length)) ?? 20;
	const heading = candidates.filter((r) => r.box.y < height * 0.34 && (r.size >= 28 || r.size >= normal * 1.25))
		.sort((a, b) => b.size - a.size || a.box.y - b.box.y)[0];
	const titleRuns = new Set(heading ? candidates.filter((r) =>
		Math.abs(r.box.y - heading.box.y) < heading.size * 0.5 && r.size >= heading.size * 0.75) : []);
	const title = bounds([...titleRuns]);
	const body = candidates.filter((r) => !titleRuns.has(r));
	const scale = mode(body.map((r) => Math.round(r.size)), body.map((r) => Array.from(r.text).length)) ?? 20;
	const role = (r: TextRun) => {
		if (r === number || r === source) return 'footnote';
		if (ticks.has(r)) return 'caption';
		if (largeNumber(r)) return 'big-number';
		if (titleRuns.has(r)) return r.size >= 60 ? 'display' : 'title';
		if (title && r.box.y >= title.bottom - 2 && r.box.y < title.bottom + 2 * r.size && r.size > scale * 1.1) return 'subtitle';
		if (r.size < scale * 0.8) return r.box.y > height * 0.8 ? 'footnote' : 'caption';
		return 'body';
	};
	const text = Lettering.of(texts.map((run) => ({ run, role: role(run) })));
	return new PrintedLayout(text, title, columnBoxes(text), number ? bounds([number]) : null,
		source ? bounds([source]) : null, chart);
}

/** 오름차순으로 작은 크기의 4%(최소 1px) 안을 한 무리로 본다. 가중 평균은 글 묶음 수에 좌우되지 않는다. */
export function typeLadder(text: readonly Lettering[]): TypeStep[] {
	const runs = text.flatMap((page, index) => page.runs.map((r) => ({ ...r, index })))
		.sort((a, b) => a.run.size - b.run.size);
	const groups: (typeof runs)[] = [];
	for (const run of runs) {
		const group = groups.at(-1), start = group?.[0]?.run.size;
		if (group && start && run.run.size - start <= Math.max(1, start * 0.04)) group.push(run);
		else groups.push([run]);
	}
	return groups.map((group) => {
		const byPage = new Map<number, typeof runs>();
		for (const r of group) {
			const page = byPage.get(r.index);
			if (page) page.push(r);
			else byPage.set(r.index, [r]);
		}
		const pages = [...byPage.values()];
		const size = (runs: typeof group) => runs.reduce((n, r) => n + r.run.size * r.characters, 0) /
			runs.reduce((n, r) => n + r.characters, 0);
		const typical = <T>(runs: typeof group, field: (r: typeof group[number]) => T) => {
			const value = mode(runs.map(field), runs.map((r) => r.characters));
			if (value === undefined) throw new Error('빈 글자 무리');
			return value;
		};
		const face = <T>(field: (r: typeof group[number]) => T) =>
			Reading.choice(pages.map((page) => typical(page, field)), typical(group, field));
		return {
			role: face((r) => r.role), font: face((r) => r.run.font),
			weight: Reading.number(pages.map((page) => typical(page, (r) => r.run.weight)), typical(group, (r) => r.run.weight)),
			size: Reading.number(pages.map(size), size(group))
		};
	});
}
