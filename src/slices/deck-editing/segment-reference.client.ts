// 에이전트 대화에 붙여 넣는 글. 사람이 읽고, 에이전트가 파일의 그 자리와 편집 화면을 바로 연다.
import type { OpenDeckJson } from './deck.wire.ts';
import type { EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { segmentTitle } from './segment-title.wire.ts';

/** 사람이 읽는 제목을 한 줄로 적는다. 제목에는 줄바꿈이 들 수 있고, 발표 문서는 줄바꿈이 든 줄을 받지 않는다 */
const oneLine = (text: string) => text.replace(/\s+/g, ' ');

/**
 * 구간 id를 적는 꼴. id는 비어 있지만 않으면 아무 글이나 되고, 붙여 받은 쪽은 이 글로 구간을 찾는다. 그래서 빈칸을 모으지 않고,
 * 빈칸·따옴표·제어 문자가 들면 JSON 문자열로 적어 그대로 되찾게 한다
 */
const idText = (id: string) => /^[^\s"\p{C}]+$/u.test(id) ? id : JSON.stringify(id);

/** 덱을 적은 첫 줄 */
const deckLine = ({ id, title }: DeckJson, workspace: string | undefined) =>
	oneLine(`덱 「${title}」 (decks/${id}/deck.json${workspace === undefined ? '' : ', 실험 ' + workspace})`);

/** 번호와 제목으로 부르는 구간의 이름 */
function nameAt({ segments }: DeckJson, { scenes }: SceneMetaListJson, index: number, firstPage = 1) {
	const segment = segments[index];
	return `${index + firstPage}번 「${segmentTitle(segment, scenes.find((meta) => meta.id === segment.scene))}」`;
}

/** 구간 하나를 적은 줄과 그 구간을 연 편집 화면의 주소. 주소 뒤에 멈춤점(&beat=)을 붙인다 */
function slideAt(deck: DeckJson, metas: SceneMetaListJson, index: number, page: string, original = index, firstPage = 1) {
	const { id, scene } = deck.segments[index];
	return {
		line: `${oneLine(`- ${nameAt(deck, metas, index, firstPage)} · 컴포넌트 ${scene} · segments[${original}]`)} · id ${idText(id)}`,
		// 짝 없는 서로게이트는 주소로 적을 수 없어 encodeURIComponent가 던진다. 비워 두면 편집기가 첫 구간을 연다. 닮은 글자로 바꾸면
		// 그 글자를 id로 가진 다른 구간이 열릴 수 있다
		edit: `${page}?segment=${id.isWellFormed() ? encodeURIComponent(id) : ''}`
	};
}

/** 사람이 알아볼 구간의 이름. 번호와 제목이고, 덱에 없는 구간이면 undefined다 */
export function segmentName({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>, id: string) {
	const index = deck.segments.findIndex((segment) => segment.id === id);
	return index < 0 ? undefined : nameAt(deck, generation.sceneMetas, index);
}

/** page는 지금 열어 둔 편집 화면의 주소다. 물음표 앞까지 적는다. element는 무대에서 고른 요소의 한 줄이고, 지금 구간 아래에 붙는다. */
export function segmentReference(
	view: Pick<EditorView, 'deck' | 'chosen' | 'workspace' | 'generation' | 'segment'>, page: string, element?: string
) {
	const { deck, chosen, workspace, generation } = view;
	const lines = deck.segments.flatMap(({ id }, index) => {
		if (!chosen.includes(id)) return [];
		const { line, edit } = slideAt(deck, generation.sceneMetas, index, page);
		return [line, `  ${edit}&beat=0`, ...(element && id === view.segment?.id ? [element] : [])];
	});
	return [deckLine(deck, workspace), ...lines, ''].join('\n');
}

/** 발표 화면이 같은 글을 만들 조각. 덱을 적은 첫 줄과, 덱 차례대로 구간마다의 줄과 편집 주소다 */
export type DeckReferencesJson = { deck: string; sourceStops?: number[]; fallbackStops?: [number, number][]; slides: { line: string; edit: string }[] };

/**
 * 연 덱의 모든 구간을 가리키는 글의 조각. page는 편집 화면의 경로다. 발표 화면이 청중이 보는 구간의 것에 제 출처와 멈춤점을 붙여
 * 복사한다. 열지 못한 덱에는 없다
 */
export function deckReferences(
	opened: OpenDeckJson, metas: SceneMetaListJson, at: { page: string; workspace?: string }
): DeckReferencesJson | undefined {
	if (!opened.ok) return undefined;
	const { deck } = opened;
	return {
		deck: deckLine(deck, at.workspace), ...(opened.sourceStops && { sourceStops: opened.sourceStops }),
		...(opened.fallbackStops && { fallbackStops: opened.fallbackStops }),
		slides: deck.segments.map((_, index) => slideAt(deck, metas, index, at.page, opened.sourceIndices?.[index], deck.firstPage))
	};
}
