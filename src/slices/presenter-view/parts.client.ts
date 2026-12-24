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

/** 구간마다 멈춤점 수 */
export const beatsBySegment = (deck: PresenterDeck): Map<number, number> => {
	const beats = new Map<number, number>();
	for (const stop of deck.stops) beats.set(stop.segment.value, Math.max(beats.get(stop.segment.value) ?? 0, stop.beat.value));
	return beats;
};

/** 그 자리가 구간 안 어디인지. 도착 화면은 「도착」, 멈춤점은 「멈춤 k / n」이다 */
export const beatText = (stop: StopNotes, beats: Map<number, number>): string =>
	stop.beat.value === 0 ? '도착' : `멈춤 ${stop.beat.value} / ${beats.get(stop.segment.value) ?? 0}`;

/** 자리를 고르는 단추의 이름. 단추에 보이는 수를 낱말로 품는다(보이는 글로 단추를 부르는 음성 조작이 닿는다) */
export const stopLabel = (stop: StopNotes, at: number, beats: Map<number, number>): string =>
	`자리 ${at + 1}, 구간 ${stop.segment.value + 1} ${beatText(stop, beats)}`;
