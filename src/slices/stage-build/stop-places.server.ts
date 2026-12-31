/** 첫 쪽 번호가 없는 덱의 안내에는 원본 순번을 유지한다. */
export const slideNumber = (index: number, sourceIndices?: readonly number[], firstPage?: number) =>
	firstPage === undefined ? (sourceIndices?.[index] ?? index) + 1 : firstPage + index;

/** 같은 슬라이드에서 실패한 자리는 묶고 편집기는 그중 첫 장면으로 연다. numbers는 덱 전체에서 1부터 센다. */
export function stopPlaces(segments: readonly string[], numbers: ReadonlySet<number>, sourceIndices?: readonly number[], firstPage?: number) {
	const places: { segment: string; beat: number; label: string }[] = [];
	let slide = 0;
	for (let start = 0; start < segments.length;) {
		const segment = segments[start];
		const scenes: number[] = [];
		let end = start;
		while (end < segments.length && segments[end] === segment) {
			if (numbers.has(end + 1)) scenes.push(end - start + 1);
			end++;
		}
		if (scenes.length) {
			const number = slideNumber(slide, sourceIndices, firstPage);
			const detail = end - start === 1 ? '' : '의 ' + scenes.join('·') + '번째 장면';
			places.push({ segment, beat: scenes[0] - 1, label: number + '번 슬라이드' + detail });
		}
		slide++;
		start = end;
	}
	return places;
}
