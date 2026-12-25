/** 파일에 있는 측정치만 담고 잰 방법과 흩어짐을 값마다 붙인다. */
const names = new Map(Object.entries({
	palette: '색 묶음', type: '글자', layout: '배치', chart: '차트',
	background: '바탕', text: '글자', fill: '채움', accent: '강조', color: '색', share: '비율',
	display: '큰 제목', title: '제목', subtitle: '부제', body: '본문', caption: '캡션', footnote: '각주',
	size: '크기', font: '글꼴', weight: '굵기', margins: '여백', top: '위', bottom: '아래', left: '왼쪽', right: '오른쪽',
	x: '가로 위치', y: '세로 위치', maxWidth: '최대 폭', columns: '단', count: '개수', gap: '간격',
	pageNumber: '쪽 번호', sourceLine: '출처 줄', axis: '축', grid: '격자', width: '두께', bars: '막대', lines: '선',
	tickFont: '눈금 글꼴', tabular: '고정폭 숫자', characters: '글자 수', imageArea: '그림 면적',
	pdf: 'PDF', image: '그림', manual: '직접 측정'
}));

/** 캔버스가 직접 붙인 이름은 번역하지 않는다. */
export const label = (name: string) => names.get(name) ?? name;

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
