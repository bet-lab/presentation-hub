/** 슬라이드 화면과 편집기의 「슬라이드 추가」가 함께 쓰는 그림의 주소와 글. */
import { pictureUrl, type DocumentLanguage } from './picture-look.client.ts';
import type { Excerpt } from './segment-search.client.ts';
import type { FoundSlide, Slide } from './slide-find.client.ts';
import type { Shot } from './take-view.client.ts';

/** 모두 펼친 마지막 단계의 그림. width를 주면 그 폭으로 줄인 것을, to를 주면 받는 덱의 테마와 문서 언어로 그린 것을 청한다. 아직 성공한 빌드가 없으면 null이다 */
export function slideShot({ look, stops, id, deck }: Slide, workspace?: string, width?: 384 | 768, to?: { theme: string; lang: DocumentLanguage }): Shot | null {
	if (!look) return null;
	const url = pictureUrl({ id: deck.id, ...(workspace !== undefined && { workspace }) }, { segment: id, beat: stops, look, ...to });
	const key = `${look}-${stops}` + (to ? `-${to.theme}-${to.lang}` : '');
	return width === undefined ? { key, url } : { key: `${key}-w${width}`, url: url && `${url}&width=${width}` };
}

/** 고른 슬라이드를 다른 테마로 미리 볼 때 쓰는 값 */
export const themedSlides = (slides: readonly Slide[], workspace?: string) => slides.map((slide) => ({
	key: slide.key, theme: slide.deck.theme, language: slide.deck.language, canvas: slide.deck.canvas,
	shot: (theme: string, lang: DocumentLanguage) => slideShot(slide, workspace, 384, { theme, lang })
}));

/** 이 기기의 날짜. 올해가 아니면 해도 적는다 */
export function editedDay(edited: number, now = new Date()): string {
	const date = new Date(edited);
	return new Intl.DateTimeFormat('ko', {
		month: 'long', day: 'numeric', ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' })
	}).format(date);
}

/** 한 화면에 나란히 보이는 칸 수와 그림 크기 */
export function tileGrid(width: number): { columns: number; picture: 384 | 768 } {
	const phone = width < 600;
	const columns = Math.max(1, Math.floor((width + 16) / (phone ? 160 : 216)));
	return { columns, picture: (width + 16) / columns - 16 > 192 ? 768 : 384 };
}

/** 그림 아래에 적는 자리. 덱마다 묶은 줄이나 덱 하나를 볼 때는 덱 이름을 되풀이하지 않는다 */
export const slidePlace = ({ slide }: FoundSlide, others: number, inDeck: boolean): string =>
	[`${slide.index + 1}번`, others > 0 && `다른 덱 ${others}곳에도`, !inDeck && slide.deck.title].filter(Boolean).join(' · ');

/** 목록에서 뒤가 잘리면 다른 덱과 이름이 같아 보이는 덱의 id. 복제한 덱은 「사본」이 맨 뒤에 붙는다 */
export function alikeDecks(decks: readonly { id: string; title: string }[]): Set<string> {
	const groups = Map.groupBy(decks, ({ title }) => title.slice(0, 24));
	return new Set([...groups.values()].flatMap((same) => same.length > 1 ? same.map(({ id }) => id) : []));
}

/** 찾은 칸에 늘 한 줄로 적는 글. 제목에서만 맞았으면 제목이 아닌 본문의 첫 문장을 적어 칸마다 줄 수가 같게 한다. 본문이 아닌 자리는 이름을 앞에 적는다 */
export function excerptLine({ slide, excerpt }: FoundSlide): Excerpt['parts'] {
	if (!excerpt) return [{ text: slide.texts.find((text) => text !== slide.title && text.includes(' ')) ?? '', hit: false }];
	return excerpt.place === '본문' ? excerpt.parts : [{ text: excerpt.place + ': ', hit: false }, ...excerpt.parts];
}

/** 에이전트 대화에 붙여 넣는 글. 편집기의 것과 꼴이 같다. page는 덱의 편집 화면 주소를 짓는다 */
export function slidesReference(slides: readonly Slide[], page: (deck: string) => string, workspace?: string): string {
	return [...Map.groupBy(slides, ({ deck }) => deck).entries()].flatMap(([deck, own]) => [
		`덱 「${deck.title}」 (decks/${deck.id}/deck.json${workspace === undefined ? '' : ', 실험 ' + workspace})`,
		...own.flatMap(({ index, title, scene, id }) => [
			`- ${index + 1}번 「${title}」 · 컴포넌트 ${scene} · segments[${index}] · id ${id}`,
			`  ${page(deck.id)}?segment=${encodeURIComponent(id)}&beat=0`
		])
	]).join('\n') + '\n';
}
