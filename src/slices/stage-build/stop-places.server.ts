/** 같은 슬라이드에서 실패한 자리는 묶고 편집기는 그중 첫 장면으로 연다. numbers는 덱 전체에서 1부터 센다. */
export function stopPlaces<T extends string | number>(segments: readonly T[], numbers: ReadonlySet<number>) {
	const places: { segment: T; beat: number; label: string }[] = [];
	let slide = 0;
	for (let start = 0; start < segments.length;) {
		const segment = segments[start];
		const scenes: number[] = [];
		let end = start;
		while (end < segments.length && segments[end] === segment) {
			if (numbers.has(end + 1)) scenes.push(end - start + 1);
			end++;
		}
		slide++;
		if (scenes.length) {
			const detail = end - start === 1 ? '' : '의 ' + scenes.join('·') + '번째 장면';
			places.push({ segment, beat: scenes[0] - 1, label: slide + '번 슬라이드' + detail });
		}
		start = end;
	}
	return places;
}
