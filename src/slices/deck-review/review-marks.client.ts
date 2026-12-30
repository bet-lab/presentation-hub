/** 실험에 남기는 메모와 라이브 참고에 하나의 번호표를 쓴다. 판과 멈춤점은 처음 실험을 고를 때 정한다. */
import type { Focus, Mark } from './notes.client.ts';
import type { ReviewPicture } from './review-picture.client.ts';

/** 같은 세대에서 그림의 입력이 같으면 원래 판의 표시를 쓴다. 식별자가 없으면 지금 판이나 그대로 보여 주고 있는 판만 받는다. */
export function sameSource(before: Pick<Focus, 'revision' | 'generation' | 'picture'>, current: Pick<ReviewPicture, 'revision' | 'generation' | 'picture'>, shown?: string) {
	if (before.generation !== current.generation) return false;
	if (before.picture && current.picture) return before.picture === current.picture;
	return before.revision === current.revision || before.revision === shown;
}

/** 글에서 사라진 번호는 양쪽에서 뺀다. 실험을 다 지우고 참고만 남은 경우 새 실험 표시를 받기 전에는 저장할 수 없다. */
export function inText(text: string, focus: Focus | undefined, filter: (text: string, marks: readonly Mark[]) => Mark[]): Focus | undefined {
	if (!focus) return;
	const { reference, ...main } = focus;
	const marks = filter(text, main.marks);
	if (reference) {
		const kept = filter(text, reference.marks);
		if (kept.length) return { ...main, marks, reference: { ...reference, marks: kept } };
	}
	if (marks.length) return { ...main, marks };
}

/** 번호가 이미 있으면 그 자리만 교체한다. 라이브에서 시작하거나 다른 그림에 표시를 이어 붙이지 않는다. */
export function markPicture(picture: ReviewPicture, compared: number, mark: Mark, focus?: Focus): Focus | undefined {
	const { revision, generation, stop, beat, segment, canvas } = picture;
	const source = { revision, generation, ...(picture.picture && { picture: picture.picture }) };
	const add = (marks: Mark[]) => [...marks.filter(({ n }) => n !== mark.n), mark].sort((a, b) => a.n - b.n);
	if (picture.which === 'next') {
		if (!focus) return { ...source, stop, beat, marks: [mark], ...(compared !== stop && { compared }) };
		if (focus.stop !== stop || focus.beat !== beat || focus.generation !== generation) return;
		return { ...focus, marks: add(focus.marks) };
	}
	if (!focus?.marks.length || compared !== (focus.compared ?? focus.stop)) return;
	const before = focus.reference;
	if (before) {
		if (!sameSource(before, picture) || before.segment !== segment || (before.beat ?? null) !== beat ||
			before.canvas.w !== canvas.w || before.canvas.h !== canvas.h) return;
		return { ...focus, reference: { ...before, marks: add(before.marks) } };
	}
	const reference = { segment, canvas, ...source, ...(beat !== null && { beat }), marks: [mark] };
	return { ...focus, reference };
}
