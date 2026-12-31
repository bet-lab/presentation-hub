import { inspectLines } from './inspect.client.ts';
import type { ObjectStage } from './object.client.ts';

type Problem = { id: string; text: string; at?: number };
type Gaps = { above: number; below: number };

type Overflow = 'outside' | 'clipped' | 'box';

export type LayoutChecks = {
	overflowsInPage(input: { w: number; h: number; quote: true; found(element: Element, kind: Overflow): void }): string | string[];
	stageGaps(): Promise<Gaps | null>;
	offCenter(gaps: Gaps): string | null;
};

/** 캡처 창구의 ready 뒤에만 묻는다. 문제의 열쇠에는 달라질 수 있는 치수를 넣지 않는다. */
export async function checkLayout(stage: ObjectStage | null, balance: boolean, checks: LayoutChecks) {
	if (!stage) throw new Error('무대를 준비하지 못했습니다.');
	const { frame } = stage.segment.placed;
	const lines = inspectLines(stage);
	const problems: Problem[] = [];
	const elements: { element: Element; kind: Overflow }[] = [];
	const overflow = checks.overflowsInPage({
		w: stage.canvas.width, h: stage.canvas.height, quote: true, found: (element, kind) => elements.push({ element, kind })
	});
	if (typeof overflow === 'string') throw new Error(overflow);
	const all = [...frame.target.querySelectorAll('*')];
	const reasons = { outside: '화면 밖으로 넘침', clipped: '화면 가장자리에서 글자 잘림', box: '글자 넘침' };
	for (const { element, kind } of elements) {
		const line = lines.find((line) => line.element === element || element.contains(line.element));
		const id = kind + ':' + all.indexOf(element);
		const label = line && (line.text.length > 18 ? line.text.slice(0, 18).trimEnd() + '…' : line.text);
		const name = line ? line.name + ' 「' + label + '」' : '요소';
		problems.push({ id, text: name + ' ' + reasons[kind], at: line?.at });
	}
	for (const { item, font } of frame.missing()) {
		if (font !== null) problems.push({ id: 'font:' + item + ':' + font, text: '글꼴 누락 · ' + font });
	}
	const gaps = balance && await checks.stageGaps();
	const uneven = gaps && checks.offCenter(gaps);
	if (uneven) problems.push({ id: 'body', text: uneven.split('. ')[0] + '.' });
	return { problems, lines: lines.map(({ at, text, name, count }) => ({ at, text, name, count })) };
}
