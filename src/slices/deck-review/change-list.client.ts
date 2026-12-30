/** 바뀐 구간의 목록과 에이전트에게 부탁할 글에 쓰는 말이다. */
import type { ChangeCause, DeckChange, SegmentChange } from './changes.wire.ts';
import type { Focus, Mark } from './notes.client.ts';

const kinds: Record<SegmentChange['kind'], string> = { changed: '바뀐 슬라이드', added: '새 슬라이드', removed: '삭제한 슬라이드', moved: '옮긴 슬라이드' };
const causes: Record<ChangeCause, string> = {
	props: '내용', scene: '모양', code: '컴포넌트', theme: '테마', adjust: '글자·위치', canvas: '비율', beats: '멈춤 지점', enter: '전환',
	source: '출처', pageFrame: '쪽 번호와 출처', notes: '노트', takes: '버전', skip: '발표 제외', section: '구역', links: '링크', marks: '글 강조'
};

/** 장면 코드만 바뀌면 멈춘 화면이 그대로일 수 있다. 라이브에서도 고친 구간은 그림이 결과와 달라 견줘도 뜻이 없다. */
export const quiet = ({ kind, moved, both, behind, now, next, causes }: SegmentChange) =>
	kind === 'changed' && !moved && !both && !behind && !!now && !!next && causes.join() === 'code';

export const causeText = (item: SegmentChange) => [
	kinds[item.kind], item.moved && item.kind !== 'moved' ? '순서 바뀜' : '', item.causes.map((cause) => causes[cause]).join(', ')
].filter(Boolean).join(' · ');

/** 0은 도착이다. 편집기와 요청 명령이 같은 자리를 같은 말로 부른다. */
export const stopName = (stop: number) => stop === 0 ? '첫 장면' : stop + 1 + '번째 장면';

type Summary = { kind: DeckChange['kind']; total: number; folded: number; looked: number; doubtful: number; settings: number };

export function summaryText({ kind, total, folded, looked, doubtful, settings }: Summary) {
	if (kind === 'added') return `새 덱입니다. 슬라이드 ${total}장이 있습니다.`;
	if (kind === 'removed') return `실험에서 삭제한 덱입니다. 슬라이드 ${total}장이 라이브에서 사라집니다.`;
	if (!total) return settings ? `덱 설정 ${settings}개가 바뀌었습니다.` : '바뀐 슬라이드가 없습니다.';
	const rest = settings ? ` 덱 설정도 ${settings}개 바뀌었습니다.` : '';
	if (looked < doubtful) return `슬라이드 ${total}장이 바뀌었습니다.${rest} 화면 비교 중 ${looked}/${doubtful}`;
	if (folded === total) return `슬라이드 ${total}장의 컴포넌트가 바뀌었고 멈춘 장면은 모두 같습니다.` + rest;
	return `슬라이드 ${total}장이 바뀌었습니다.` + (folded ? ` 그 가운데 ${folded}장은 멈춘 장면이 같습니다.` : '') + rest;
}

type Spot = { deck: string; segment: string; number: number; title: string; stop: number };
/** 글과 함께 복사할 표시다. 글만 있는 예전 메모에는 표시가 없다. */
export type AskNote = Spot & { text: string; targets?: string[] };

/** 글만 전달해도 번호가 가리키는 원본, 자료, 영역과 두 그림의 차이를 알 수 있게 적는다. */
export function targetLines(focus: Focus, label: (mark: Mark) => string): string[] {
	const picture = (name: string, target: Pick<Focus, 'marks' | 'revision'> & { beat?: number | null }) =>
		target.marks.map((mark) => {
			const { x, y, w, h } = mark.region;
			const { id, from, data, code } = mark.object ?? {};
			return [name, label(mark), id, from && 'props' + from, data && JSON.stringify(data), code && JSON.stringify(code),
				`영역 (${x}, ${y}) ${w}×${h}`, target.beat == null ? '도착' : '진행도 ' + target.beat, '판 ' + target.revision].filter(Boolean).join(' · ');
		});
	return [...picture('실험', focus), ...(focus.reference ? picture('라이브 참고', focus.reference) : [])];
}

const spot = ({ deck, segment, number, title, stop }: Spot) =>
	`${deck} 덱 ${number}번 슬라이드 「${title}」(${segment})` + (stop ? ' ' + stopName(stop) : '');
const listed = (notes: readonly AskNote[]) => notes.flatMap((note, index) =>
	[`${index + 1}. ${spot(note)}`, ...[...note.text.split('\n'), ...note.targets ?? []].map((line) => '   ' + line)]);
const LAST = '고친 뒤 비교 화면 주소를 다시 알려 주세요.';

/** 글이 요청 파일로 남은 뒤에 붙여 넣는다. */
export const returnedText = (name: string, notes: readonly AskNote[]) => [
	`실험 ${name}에서 고칠 점 ${notes.length}개를 요청으로 남겼습니다. 읽고 ${LAST}`, ...listed(notes)
].join('\n');

/** 요청으로 보내지 않고 글로만 부탁할 때 쓴다. here는 보고 있는 자리다. */
export function askText(name: string, { blocks, notes, here }: { blocks: readonly string[]; notes: readonly AskNote[]; here: Spot | null }) {
	return [
		`실험 ${name}의 비교 화면을 보고 있습니다.`,
		...(blocks.length ? ['라이브에 합칠 수 없는 까닭입니다.', ...blocks.map((block) => '- ' + block)] : []),
		...(notes.length ? [`고칠 점 ${notes.length}개입니다.`, ...listed(notes)] : []), LAST,
		...(!notes.length && here ? ['', '보고 있는 장면: ' + spot(here)] : [])
	].join('\n');
}
