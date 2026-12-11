export type ColorName = 'red' | 'green' | 'blue' | 'magenta' | 'cyan' | 'other';

// 채널이 150 이상이면 켜짐, 100 이하면 꺼짐이다. 그 사이에 든 채널이 하나라도 있으면 어느 색도 아니다.
const ON = 150;
const OFF = 100;

// 켜진 채널(빨강·초록·파랑 차례)로 이름을 찾는다.
const NAMES: Readonly<Record<string, ColorName>> = {
	'100': 'red',
	'010': 'green',
	'001': 'blue',
	'101': 'magenta',
	'011': 'cyan'
};

// 화면에서 잰 색을 시험 매체의 단색 이름으로 가른다. 영상의 색 변환과 화면의 색 관리로 값이 조금 달라도 같은 이름이 된다.
export function classify(rgb: readonly [number, number, number]): ColorName {
	let key = '';
	for (const c of rgb) {
		if (c >= ON) key += '1';
		else if (c <= OFF) key += '0';
		else return 'other';
	}
	return NAMES[key] ?? 'other';
}
