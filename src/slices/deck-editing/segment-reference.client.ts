// 에이전트 대화에 붙여 넣는 글. 사람이 읽고, 에이전트가 파일의 그 자리와 편집 화면을 바로 연다.
import type { EditorView } from './editor.client.ts';
import { segmentTitle } from './segment-title.wire.ts';

/** 사람이 알아볼 구간의 이름. 번호와 제목이고, 덱에 없는 구간이면 undefined다 */
export function segmentName({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>, id: string) {
	const index = deck.segments.findIndex((segment) => segment.id === id);
	const segment = deck.segments[index];
	return segment && `${index + 1}번 「${segmentTitle(segment, generation.sceneMetas.scenes.find((meta) => meta.id === segment.scene))}」`;
}

/** 구간 하나의 두 줄 */
function segmentLines(view: EditorView, index: number, page: string) {
	const { id, scene } = view.deck.segments[index];
	return [
		`- ${segmentName(view, id)} · 장면 ${scene} · segments[${index}] · id ${id}`,
		`  ${page}?segment=${encodeURIComponent(id)}&beat=0`
	];
}

/** page는 지금 열어 둔 편집 화면의 주소다. 물음표 앞까지 적는다. element는 무대에서 고른 요소의 한 줄이고, 지금 구간 아래에 붙는다. */
export function segmentReference(view: EditorView, page: string, element?: string) {
	const { deck, chosen, workspace } = view;
	const lines = deck.segments.flatMap(({ id }, index) => chosen.includes(id) ? [...segmentLines(view, index, page), ...(element && id === view.segment?.id ? [element] : [])] : []);
	return [`덱 「${deck.title}」 (decks/${deck.id}/deck.json${workspace === undefined ? '' : ', 실험 ' + workspace})`, ...lines, ''].join('\n');
}
