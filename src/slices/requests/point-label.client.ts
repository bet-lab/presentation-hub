/** 요청 글에 남은 번호와 그림에서 보이는 번호를 함께 관리한다. */
import { markName, objectName } from './object.values.ts';
import type { MarkJson, ObjectJson } from './request.wire.ts';

const numbers = Array.from({ length: 20 }, (_, index) => index + 1);

/** 같은 값이라도 계열과 범주로 가른다. 그 밖에는 물체 이름과 화면의 글이나 장면이 준 자료를 함께 쓴다. */
export function pointDescription(object?: ObjectJson, withName = false): string {
	if (!object) return '영역만 표시';
	const { 계열, 범주, 값, 행, 열, 날짜, 쪽, 표시, 제목, 이름, 설명, text, ...other } = object.data ?? {};
	if (계열 || 범주) return [withName && objectName(object), 계열, 범주, 값].filter(Boolean).join(' · ');
	const details = new Set([행, 열, 날짜, 쪽, 표시, 제목, 이름, 값, ...Object.values(other), 설명, text].filter(Boolean));
	if (object.id && object.id === 쪽) details.delete(쪽);
	return [objectName(object), ...details].join(' · ');
}

/** 글의 번호를 앞에 둬서 그림의 표시와 짝을 맞춘다. */
export function pointLabel(mark: MarkJson): string {
	return markName(mark.n) + ' ' + pointDescription(mark.object);
}

/** 글에 같은 번호가 여러 번 있어도 자리는 한 번만, 원본 배열을 바꾸지 않고 번호순으로 준다. */
export function marksInText(text: string, marks: readonly MarkJson[]): MarkJson[] {
	return marks.filter(({ n }) => text.includes(markName(n))).toSorted((a, b) => a.n - b.n);
}

/** 발표 화면과 같이 마지막 번호 다음을 쓰고, ⑳까지 썼으면 지운 번호부터 채운다. */
export function nextMarkNumber(text: string): number | null {
	const last = numbers.findLast((n) => text.includes(markName(n))) ?? 0;
	return last < numbers.length ? last + 1 : numbers.find((n) => !text.includes(markName(n))) ?? null;
}
