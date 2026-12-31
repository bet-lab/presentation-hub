// 발표자 보기의 화면과 전체 보기가 함께 쓰는 요소 만들기와 자리의 글.
import type { PresenterDeck, StopNotes } from './boot.model.ts';

export const element = <K extends keyof HTMLElementTagNameMap>(
	doc: Document,
	tag: K,
	className: string,
	text?: string
): HTMLElementTagNameMap[K] => {
	const made = doc.createElement(tag);
	if (className !== '') made.className = className;
	if (text !== undefined) made.textContent = text;
	return made;
};

export const button = (doc: Document, className: string, text: string): HTMLButtonElement => {
	const made = element(doc, 'button', className, text);
	made.type = 'button';
	return made;
};

/**
 * 도구 단추. 눈에는 아이콘만 보이고, 마우스를 올리거나 초점이 가면 이름과 키가 뜬다(presenter-tools.css). 단추의 글은 지우지 않는다.
 * 화면 낭독기와 음성 조작이 그 글을 읽는다. value 는 아이콘 옆에 남길 수다
 */
export const setTool = (control: HTMLButtonElement, name: string, key?: string, value = ''): void => {
	control.classList.add('ph-tool');
	control.dataset.tip = key === undefined ? name : `${name} (${key})`;
	if (value === '') control.textContent = name;
	else control.replaceChildren(element(control.ownerDocument, 'span', 'ph-tool-value', value), ' ' + name);
};

/** 구간마다 서는 자리 수(도착 화면과 멈춤점) */
export const placesBySegment = (deck: PresenterDeck): Map<number, number> => {
	const places = new Map<number, number>();
	for (const stop of deck.stops) places.set(stop.segment.value, (places.get(stop.segment.value) ?? 0) + 1);
	return places;
};

/** 슬라이드 번호. 청중 화면에 찍히는 쪽 번호와 같은 수라, 그 번호를 숨긴 덱에서도 몇째 슬라이드인지로 읽힌다 */
export const slideNumber = (stop: StopNotes): number => stop.page?.value ?? stop.segment.value + 1;

/** 그 슬라이드 안의 몇째 자리인지 「2 / 3」으로. 한 번만 서는 슬라이드면 빈 글이다 */
export const beatText = (stop: StopNotes, places: Map<number, number>): string => {
	const count = places.get(stop.segment.value) ?? 1;
	return count > 1 ? `${stop.beat.value + 1} / ${count}` : '';
};

/** 자리를 고르는 단추의 이름. 단추에 보이는 수를 낱말로 품는다(보이는 글로 단추를 부르는 음성 조작이 닿는다) */
export const stopLabel = (stop: StopNotes, places: Map<number, number>): string =>
	[`슬라이드 ${slideNumber(stop)}`, beatText(stop, places)].filter((part) => part !== '').join(', ');
