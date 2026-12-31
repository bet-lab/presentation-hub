/** 정지 자리 번호(0부터)를 슬라이드 번호와 그 안의 장면 번호로 푼다. 편집기·발표자 보기와 같은 기준을 쓴다. */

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

/**
 * /stops 가 내려 준 슬라이드별 실제 장면 수(기본 장면 포함)와 전체 장면 수가 일치할 때만 자리 표를 만든다.
 * 응답 누락·잘못된 총합·비정상 값(작은 total 에 거대 값 포함)은 전개 루프 전에 걸러 null 로 후퇴한다.
 */
export function slidePlaces(
	counts: readonly number[] | null | undefined,
	totalStops: number,
	labels?: readonly string[]
): StopPlace[] | null {
	if (!counts?.length || !Number.isSafeInteger(totalStops) || totalStops <= 0) return null;
	if (counts.length > totalStops) return null;
	let sum = 0;
	for (const sceneCount of counts) {
		if (!Number.isSafeInteger(sceneCount) || sceneCount < 1 || sceneCount > totalStops - sum) return null;
		sum += sceneCount;
	}
	if (sum !== totalStops) return null;

	const useLabels = labels?.length === counts.length ? labels : undefined;
	const places: StopPlace[] = [];
	const totalSlides = counts.length;
	for (let s = 0; s < totalSlides; s++) {
		const sceneCount = counts[s];
		const label = useLabels?.[s];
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
				...(label ? { label } : {})
			});
		}
	}
	return places;
}

/** 슬라이드 번호와 그 안의 장면 번호. select와 확대·비교 요약의 주 표기다. */
export function positionPrimary(place: StopPlace | null, index: number, total: number): string {
	if (!place) return total > 0 ? `장면 ${index + 1} / ${total}` : '장면 없음';
	const core = `슬라이드 ${place.slide} / ${place.totalSlides} · 장면 ${place.scene} / ${place.sceneCount}`;
	return place.label ? `${core} · ${place.label}` : core;
}

/** 도구 줄 select 의 각 항목 글. 이름이 있으면 좁은 칸에서도 잘리지 않게 앞에 둔다. */
export function optionLabel(place: StopPlace | null, index: number, total: number): string {
	if (place?.label) return `${place.label} · 슬라이드 ${place.slide} / ${place.totalSlides}${place.sceneCount > 1 ? ` · 장면 ${place.scene} / ${place.sceneCount}` : ''}`;
	return positionPrimary(place, index, total);
}

/** 격자 열 머리 단추의 짧은 표기. 좁은 화면에서도 슬라이드와 장면 번호가 잘리지 않게 한다. */
export function columnLabel(place: StopPlace | null, index: number, total: number): string {
	if (!place) return total > 0 ? `${index + 1}번` : '';
	if (place.label && place.sceneCount === 1) return `슬라이드 ${place.slide} · ${place.label}`;
	return `${place.label ?? `슬라이드 ${place.slide}`} · 장면 ${place.scene}/${place.sceneCount}`;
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

export type SlideKeyState = {
	/** 현재 입력 묶음의 숫자 문자열 */
	readonly typed: string;
	/** 이 입력 묶음을 시작한 시점의 정지 자리 번호 */
	readonly origin: number;
	/** 직전 키 입력으로 이동을 요청한 정지 자리 번호 */
	readonly lastStop: number;
};

/**
 * 장면 선택 칸의 숫자 키 입력을 해석한다.
 * 여러 자리 숫자(예: 11)는 첫 숫자에서 중간 이동한 자리가 아니라 입력 묶음을 시작한 위치(origin) 기준으로 장면을 순환한다.
 * 묶음 확장이 유효하지 않으면 현재 위치 기준으로 새 단일 숫자 입력을 시작한다.
 */
export function advanceSlideKey(
	places: readonly StopPlace[] | null,
	total: number,
	currentStop: number,
	key: string,
	state: SlideKeyState | null
): { target: number | null; state: SlideKeyState | null } {
	if (!/^[0-9]$/.test(key) || total <= 0) return { target: null, state: null };

	if (state) {
		const candidate = state.typed + key;
		const multi = stopForSlideKey(places, total, state.origin, Number(candidate));
		if (multi !== null) {
			return { target: multi, state: { typed: candidate, origin: state.origin, lastStop: multi } };
		}
	}

	const baseStop = state ? state.lastStop : currentStop;
	const single = key !== '0' ? stopForSlideKey(places, total, baseStop, Number(key)) : null;
	if (single === null) return { target: null, state: null };
	return { target: single, state: { typed: key, origin: baseStop, lastStop: single } };
}

/** 표시 제목이 다른 덱과 겹치는 덱 id 집합을 구한다. 고유한 제목의 덱은 포함하지 않는다. */
export function duplicateDeckIds(
	decks: readonly { id: string; title: string }[],
	current?: { id: string; title: string } | null
): ReadonlySet<string> {
	const entries = new Map<string, string>();
	for (const item of decks) entries.set(item.id, (item.title || item.id).trim());
	if (current?.id) entries.set(current.id, (current.title || current.id).trim());
	const counts = new Map<string, number>();
	for (const label of entries.values()) counts.set(label, (counts.get(label) ?? 0) + 1);
	const duplicates = new Set<string>();
	for (const [id, label] of entries) {
		if ((counts.get(label) ?? 0) > 1) duplicates.add(id);
	}
	return duplicates;
}

/** 일반 덱 선택 옵션의 글. 제목이 겹치는 덱은 긴 제목에서도 ID가 가려지지 않게 ID를 앞에 둔다. */
export function deckOptionLabel(
	choice: { id: string; title: string },
	duplicates: ReadonlySet<string>
): string {
	const label = choice.title || choice.id;
	if (!duplicates.has(choice.id)) return label;
	return label === choice.id ? choice.id : `${choice.id} · ${label}`;
}
