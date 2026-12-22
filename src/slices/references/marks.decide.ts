/** 판정 메모와 수집 노트에는 영향을 주지 않고 까닭만 결정한다. */
import { Disliked, Liked, Undecided, type Opinion, type ReasonBook } from './item.model.ts';
import type { ReasonWord } from './item.values.ts';

/** 판정이 없을 때 선택할 수 있는 까닭은 없다. */
export function allowedReasons(book: ReasonBook, opinion: Opinion): readonly ReasonWord[] {
	if (opinion instanceof Liked) return book.likes;
	if (opinion instanceof Disliked) return book.dislikes;
	if (opinion instanceof Undecided) return [];
	const exhaustive: never = opinion;
	return exhaustive;
}

/** 첫 선택에서는 함께 고른 까닭도 받는다. 판정의 방향을 바꾸거나 지우면 까닭을 비운다. */
export function nextReasons(
	before: Opinion, after: Opinion,
	current: readonly ReasonWord[] | undefined, requested: readonly ReasonWord[] | undefined
): readonly ReasonWord[] | undefined {
	if (before instanceof Liked && !(after instanceof Liked)) return [];
	if (before instanceof Disliked && !(after instanceof Disliked)) return [];
	if (before instanceof Undecided || before instanceof Liked || before instanceof Disliked) return requested ?? current;
	const exhaustive: never = before;
	return exhaustive;
}
