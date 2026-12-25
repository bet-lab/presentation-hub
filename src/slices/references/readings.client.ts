/** 파일에 있는 측정치만 담고 잰 방법과 흩어짐을 값마다 붙인다. */
import type { LibraryItemJson } from './item.wire.ts';

const names = new Map(Object.entries({
	palette: '색 묶음', type: '글자', layout: '배치', chart: '차트',
	background: '바탕', text: '글자', fill: '채움', accent: '강조', color: '색', share: '비율',
	display: '큰 제목', title: '제목', subtitle: '부제', body: '본문', 'big-number': '큰 숫자', caption: '캡션', footnote: '각주',
	size: '크기', font: '글꼴', weight: '굵기', margins: '여백', top: '위', bottom: '아래', left: '왼쪽', right: '오른쪽',
	x: '가로 위치', y: '세로 위치', maxWidth: '최대 폭', columns: '단', count: '개수', gap: '간격',
	pageNumber: '쪽 번호', sourceLine: '출처 줄', axis: '축', grid: '격자', width: '두께', bars: '막대', lines: '선',
	tickFont: '눈금 글꼴', tabular: '고정폭 숫자', characters: '글자 수', imageArea: '그림 면적',
	pdf: 'PDF', image: '그림', manual: '직접 측정'
}));

/** 캔버스가 직접 붙인 이름은 번역하지 않는다. */
export const label = (name: string) => names.get(name) ?? name;

/** 고르개와 단추에 적는 조각의 이름. 조각을 고르지 않았으면 항목 전체다. */
export function pieceName(kind: LibraryItemJson['kind'], piece?: string) {
	if (!piece) return '항목 전체';
	if (kind !== 'deck') return piece;
	return piece.startsWith('page-') ? piece.slice(5) + '쪽' : label(piece);
}

/** 표에서 지나치게 긴 소수만 줄인다. */
function numberText(value: number) {
	return Number(value.toPrecision(5)).toLocaleString('ko-KR', { maximumSignificantDigits: 5 });
}

/** 화면에 표시할 항목의 순서를 보존한다. */
export type ReadingRow = { field: string; value: string; method: string };

/** 검증한 PDF 측정 트리를 단위와 근거가 보이는 행으로 편다. */
export function readings(tree: unknown, path = ''): ReadingRow[] {
	if (!tree || typeof tree !== 'object') return [];
	if ('value' in tree && 'spread' in tree && 'source' in tree && typeof tree.spread === 'number') {
		const raw = tree.value;
		const value = typeof raw === 'boolean' ? raw ? '예' : '아니요' : typeof raw === 'number' ? numberText(raw) : String(raw);
		return [{ field: path, value, method: label(String(tree.source)) + ' · 흩어짐 ' + numberText(tree.spread) }];
	}
	if (Array.isArray(tree)) return tree.flatMap((part, i) => readings(part, path + ' ' + (i + 1)));
	const role = 'role' in tree && typeof tree.role === 'string' ? label(tree.role) : '';
	return Object.entries(tree).flatMap(([key, value]) => readings(value, [path, role, label(key)].filter(Boolean).join(' ')));
}

type Measurements = NonNullable<NonNullable<Extract<LibraryItemJson, { kind: 'deck' }>['detail']>['measurements']>;
const inks = ['background', 'text', 'fill', 'accent'] as const;
/** 큰 글자부터. 여기 없는 역할은 파일의 순서대로 뒤에 잇는다. */
const steps = ['display', 'big-number', 'title', 'subtitle', 'body', 'caption', 'footnote'];
const order = (role: string) => steps.includes(role) ? steps.indexOf(role) : steps.length;

/**
 * 덱의 인상을 말하는 값만 고른다. 색은 역할마다 넓게 쓴 둘까지이고, 앞 역할에 나온 색은 되풀이하지 않는다. 쪽의 0.5%도 덮지 않은 색은
 * 그 역할의 첫 색일 때만 남긴다. 글자 크기는 역할마다 가장 작은 값과 큰 값을 잇는다.
 */
export function impression({ palette = [], type = [], layout }: Measurements) {
	const colors: { role: string; color: string }[] = [];
	for (const role of inks) {
		const used = palette.filter((ink) => ink.role === role && !colors.some(({ color }) => color === ink.color.value))
			.toSorted((a, b) => b.share.value - a.share.value);
		for (const ink of used.filter(({ share }, i) => !i || share.value >= 0.005).slice(0, 2)) {
			colors.push({ role: label(role), color: ink.color.value });
		}
	}
	const sizes = [...Map.groupBy(type, ({ role }) => role)].toSorted(([a], [b]) => order(a) - order(b)).map(([role, group]) => {
		const [low, high] = [Math.min, Math.max].map((pick) => Math.round(pick(...group.map(({ size }) => size.value))));
		return label(role) + ' ' + (low === high ? low : low + '–' + high);
	});
	const edges = Object.entries(layout?.margins ?? {}).map(([edge, { value }]) => label(edge) + ' ' + Math.round(value));
	const lines = [['글자 크기', sizes.join(' · ')], ['여백', edges.join(' · ')]].filter(([, text]) => text);
	return { colors, lines };
}
