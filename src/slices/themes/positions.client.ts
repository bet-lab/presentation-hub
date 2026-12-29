/** 정지 자리 번호(0부터)를 슬라이드 번호와 그 안의 장면 번호로 푼다. 편집기·발표자 보기와 같은 기준을 쓴다. */

export type SlideBeatCount = { title?: string; stops: number };

export type StopPlace = {
	/** 0부터 세는 정지 자리 번호 */
	readonly index: number;
	/** 1부터 세는 전체 장면 순번 */
	readonly stop: number;
	readonly totalStops: number;
	/** 1부터 세는 슬라이드 번호 */
	readonly slide: number;
	readonly totalSlides: number;
	/** 그 슬라이드 안의 1부터 세는 장면 번호 */
	readonly scene: number;
	readonly sceneCount: number;
	/** 견본처럼 짧은 자리 이름이 있을 때만 적는다 */
	readonly label?: string;
};

/** 내장 견본 덱(specimen.values.ts)의 6장·8장면 구성 */
const SPECIMEN_SLIDES: readonly { label: string; beats: number }[] = [
	{ label: '표지', beats: 0 },
	{ label: '두 단', beats: 0 },
	{ label: '큰 숫자', beats: 0 },
	{ label: '막대 차트', beats: 0 },
	{ label: '선 차트', beats: 0 },
	{ label: '도형', beats: 2 }
];

export const SPECIMEN_SLIDE_COUNT = SPECIMEN_SLIDES.length;

function expand(
	slides: readonly { stops: number; label?: string }[],
	totalStops: number
): StopPlace[] | null {
	if (!slides.length || totalStops <= 0) return null;
	const places: StopPlace[] = [];
	const totalSlides = slides.length;
	for (let s = 0; s < totalSlides; s++) {
		const entry = slides[s];
		const sceneCount = entry.stops + 1;
		for (let b = 0; b < sceneCount; b++) {
			const index = places.length;
			places.push({
				index,
				stop: index + 1,
				totalStops,
				slide: s + 1,
				totalSlides,
				scene: b + 1,
				sceneCount,
				...(entry.label ? { label: entry.label } : {})
			});
		}
	}
	return places.length === totalStops ? places : null;
}

/** 내장 견본 덱의 자리 표. 전체 장면 수가 맞을 때만 쓴다. */
export function specimenPlaces(totalStops: number): StopPlace[] | null {
	return expand(
		SPECIMEN_SLIDES.map(({ label, beats }) => ({ stops: beats, label })),
		totalStops
	);
}

/** 내용 덱의 슬라이드 목록(/slides.json)과 /stops의 전체 장면 수가 일치할 때만 자리 표를 만든다. */
export function deckPlaces(
	slides: readonly SlideBeatCount[] | null | undefined,
	totalStops: number
): StopPlace[] | null {
	if (!slides) return null;
	return expand(
		slides.map(({ stops }) => ({ stops })),
		totalStops
	);
}

/** 슬라이드 번호와 그 안의 장면 번호. select와 확대·비교 요약의 주 표기다. */
export function positionPrimary(place: StopPlace | null, index: number, total: number): string {
	if (!place) return total > 0 ? `장면 ${index + 1} / ${total}` : '장면 없음';
	const core = `슬라이드 ${place.slide} / ${place.totalSlides} · 장면 ${place.scene} / ${place.sceneCount}`;
	return place.label ? `${core} · ${place.label}` : core;
}

/** 도구 줄 select 의 각 항목 글. */
export function optionLabel(place: StopPlace | null, index: number, total: number): string {
	return positionPrimary(place, index, total);
}

/** 격자 열 머리 단추의 짧은 표기. 좁은 화면에서도 슬라이드와 장면 번호가 잘리지 않게 한다. */
export function columnLabel(place: StopPlace | null, index: number, total: number): string {
	if (!place) return total > 0 ? `${index + 1}번` : '';
	if (place.label && place.sceneCount === 1) return `슬라이드 ${place.slide} · ${place.label}`;
	return `슬라이드 ${place.slide} · 장면 ${place.scene}/${place.sceneCount}`;
}

/** 접근성 이름과 툴팁에 쓰는 전체 위치 설명. 슬라이드·장면을 앞에 두고 전체 순번은 보조로 붙인다. */
export function fullPositionLabel(place: StopPlace | null, index: number, total: number): string {
	if (!place) return total > 0 ? `장면 ${index + 1} / ${total}` : '장면 없음';
	return `${positionPrimary(place, index, total)} · 전체 ${place.stop} / ${place.totalStops}`;
}

/**
 * 장면 선택 칸에서 숫자 키로 해당 슬라이드로 이동한다.
 * 이미 그 슬라이드에 있고 장면이 여럿이면 다음 장면으로 순환한다.
 */
export function stopForSlideKey(
	places: readonly StopPlace[] | null,
	total: number,
	currentStop: number,
	slideNumber: number
): number | null {
	if (!Number.isInteger(slideNumber) || slideNumber < 1 || total <= 0) return null;
	if (!places) return slideNumber <= total ? slideNumber - 1 : null;
	const matches = places.filter((place) => place.slide === slideNumber);
	if (!matches.length) return null;
	const currentIndex = matches.findIndex((place) => place.index === currentStop);
	if (currentIndex >= 0 && matches.length > 1) {
		return matches[(currentIndex + 1) % matches.length].index;
	}
	return matches[0].index;
}
