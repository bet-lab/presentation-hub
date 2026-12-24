import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';

// 효과 장면의 브라우저 시험(tests/e2e/effect-scenes.spec.ts)이 내용 폴더의 사본에 써 넣는 덱과 그 글. 글은 넘침과 줄 맞춤을 보려고
// 길게 적은 것이 섞여 있다.

export const CANVASES = [720, 800] as const;
export const THEMES = ['default', 'night-field', 'paper-register'] as const;

// 예제 내용의 매체 둘(comparison 의 preview.json 이 가리키는 그림)과, 저장소에 없는 매체
const picture = (src: string, alt: string) => ({ kind: 'image', src: `media:${src}`, alt });
const LEFT_PICTURE = picture('fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946', '좌우 대칭 무늬');
const RIGHT_PICTURE = picture('9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc', '뒤섞인 무늬');
const NO_PICTURE = { kind: 'none' };

// 가로세로 비가 아주 다른 두 그림(8:1 과 1:1). 화면에서 화소로 찾을 수 있게 테마에 없는 한 색으로 칠한다
export const WIDE_COLOR: [number, number, number] = [255, 0, 255];
export const SQUARE_COLOR: [number, number, number] = [0, 255, 255];

function solidPng(width: number, height: number, color: [number, number, number]): { sha256: string; bytes: Buffer } {
	const img = new PNG({ width, height });
	for (let at = 0; at < img.data.length; at += 4) img.data.set([...color, 255], at);
	const bytes = PNG.sync.write(img);
	return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes };
}
const WIDE = solidPng(1600, 200, WIDE_COLOR);
const SQUARE = solidPng(600, 600, SQUARE_COLOR);
const WIDE_PICTURE = picture(WIDE.sha256, '넓은 그림');
const SQUARE_PICTURE = picture(SQUARE.sha256, '정사각 그림');

export const LABEL = '오늘의 질문';
export const SHORT_QUESTION = '규칙은 이렇게 단순한데 왜 결과는 예측하기 어려울까?';
export const LONG_QUESTION =
	'이웃한 세 칸만 보고 다음 상태를 정하는 아주 짧은 규칙이 어떻게 무작위처럼 보이는 무늬를 끝없이 만들어 내며, 우리는 왜 그 결과를 미리 알 수 없을까?';
const LONG_TITLE = '같은 모양의 짧은 규칙인데도 보는 칸의 수가 다르면 무늬가 전혀 다르게 자란다';

/** 왼쪽 글만 긴 두 안. 그림은 인자로 고른다 */
const comparison = (left: unknown, right: unknown) => ({
	title: LONG_TITLE,
	leftName: '양옆 두 칸만 보고 정하는 규칙 90',
	leftText: '양옆 두 칸의 상태가 서로 다르면 켜지고 같으면 꺼진다. 한 칸에서 시작해도, 여러 칸에서 시작해도 겹쳐 그린 삼각형이 그대로 되풀이된다.',
	leftPicture: left,
	leftConclusion: '몇 세대 뒤든 식 하나로 끝까지 계산할 수 있다',
	leftColor: '--color-text-secondary',
	rightName: '규칙 30',
	rightText: '가운데 칸까지 본다.',
	rightPicture: right,
	rightConclusion: '돌려 봐야 안다',
	rightColor: '--color-accent'
});

const entry = (kind: 'done' | 'ahead', date: string, name: string, text: string) => ({ kind, date, name, text });
export const SEVEN = [
	entry('done', '1940년대', '자기를 베끼는 기계', '격자 위의 규칙으로 복제를 설명했다'),
	entry('done', '1970', '생명 게임', '간단한 규칙 몇 개가 잡지 칼럼으로 퍼졌다'),
	entry('done', '1983', '규칙 번호', '한 줄 규칙 256개에 번호가 붙었다'),
	entry('done', '2004', '규칙 110', '컴퓨터만큼 계산할 수 있다는 논문이 나왔다'),
	entry('ahead', '다음 주', '전부 그려 보기', '256개를 한 장에 모아 비교한다'),
	entry('ahead', '다음 달', '상태 늘리기', '켜짐과 꺼짐에 세 번째 상태를 더한다'),
	entry('ahead', '내년', '두 줄로 넓히기', '이웃을 여덟 칸으로 늘려 본다')
];
/** 지난 일 둘, 앞으로 할 일 둘 */
export const FOUR = SEVEN.slice(2, 6);
const timeline = (items: typeof SEVEN, title = '생명 게임에서 규칙 110의 증명까지', now = '지금') => ({ title, items, now });

type Segment = { scene: 'key-question' | 'comparison' | 'timeline'; props: unknown; beats: number[] };
const question = (text: string, beats: number[]): Segment => ({ scene: 'key-question', props: { label: LABEL, question: text }, beats });

/** 그림 둘이 모두 1.8배쯤으로만 줄어드는 짧은 글의 두 안 */
const BRIEF = {
	...comparison(RIGHT_PICTURE, RIGHT_PICTURE),
	title: '한 칸 더 보면 무늬가 달라진다',
	leftName: '규칙 90',
	leftText: '양옆 두 칸만 본다.',
	leftConclusion: '끝까지 예측할 수 있다'
};

/** 되감기 덱. 정지 자리 여덟: 질문 0·0.3·0.7·1, 두 안, 타임라인 0·0.5·1 */
export const REWIND: Segment[] = [
	question(LONG_QUESTION, [0.3, 0.7, 1]),
	{ scene: 'comparison', props: BRIEF, beats: [] },
	{ scene: 'timeline', props: timeline(SEVEN, LONG_TITLE), beats: [0.5, 1] }
];
/** 되감기 덱의 끝 정지 자리 */
export const LAST = 7;
/** 그림이 없음, 한쪽만, 둘 다 */
const PICTURES: Segment[] = [
	[NO_PICTURE, NO_PICTURE],
	[LEFT_PICTURE, NO_PICTURE],
	[LEFT_PICTURE, RIGHT_PICTURE]
].map(([left, right]) => ({ scene: 'comparison', props: comparison(left, right), beats: [] }));
/** 항목 넷과 일곱. 저마다 도착 화면과 진행도 0.5·1 */
const LINES: Segment[] = [FOUR, SEVEN].map((items) => ({ scene: 'timeline', props: timeline(items), beats: [0.5, 1] }));
/** 넓은 그림과 정사각 그림을 좌우에 놓고, 다음 자리에서 좌우를 바꾼다 */
const UNEVEN: Segment[] = [
	[WIDE_PICTURE, SQUARE_PICTURE],
	[SQUARE_PICTURE, WIDE_PICTURE]
].map(([left, right]) => ({ scene: 'comparison', props: comparison(left, right), beats: [] }));
/** 모든 항목이 앞으로 할 일이고 지금 표시 글이 긴 타임라인. 도착 화면과 진행도 1 */
const AHEAD: Segment[] = [
	{ scene: 'timeline', props: timeline(FOUR.map((item) => ({ ...item, kind: 'ahead' })), undefined, '2026년 12월 24일 지금'), beats: [1] }
];
/** 예시 글의 세 장면. 질문과 타임라인은 도착 화면과 진행도 1 */
const PLAIN: Segment[] = [
	question(SHORT_QUESTION, [1]),
	{ scene: 'comparison', props: comparison(LEFT_PICTURE, RIGHT_PICTURE), beats: [] },
	{ scene: 'timeline', props: timeline(FOUR), beats: [1] }
];
/** 화면에 다 담기지 않는 긴 글. 두 줄 제목 아래에 그림 없는 두 안, 왼쪽에만 그림이 있는 두 안, 설명이 긴 타임라인을 차례로 놓는다 */
const TOO_LONG = '같은 규칙을 처음부터 다시 돌려도 한 칸만 달라지면 전혀 다른 무늬가 자라는 까닭을 차례로 설명한다. '.repeat(5).trim();
const SPILL: Segment[] = [
	{ scene: 'comparison', props: { ...comparison(NO_PICTURE, NO_PICTURE), leftText: TOO_LONG }, beats: [] },
	{ scene: 'comparison', props: { ...comparison(LEFT_PICTURE, NO_PICTURE), leftText: TOO_LONG }, beats: [] },
	{ scene: 'timeline', props: timeline(FOUR.map((item) => ({ ...item, text: TOO_LONG.slice(0, 160) })), LONG_TITLE), beats: [] }
];
/** 두 줄 제목과 선 사이에 빠듯하게 담기는 타임라인. 항목 넷의 설명은 테마의 글 크기에 맞춘 길이로, 일곱의 설명은 24자로 놓는다 */
const snug = (theme: string): Segment[] => [
	{ items: FOUR, length: theme === 'night-field' ? 40 : 60 },
	{ items: SEVEN, length: 24 }
].map(({ items, length }) => ({
	scene: 'timeline',
	props: timeline(items.map((item) => ({ ...item, date: '1983', name: '규칙 번호', text: TOO_LONG.slice(0, length).trim() })), LONG_TITLE),
	beats: []
}));

async function putMedia(root: string, { sha256, bytes }: { sha256: string; bytes: Buffer }): Promise<void> {
	const prefix = sha256.slice(0, 2);
	for (const folder of ['objects', 'meta']) await mkdir(join(root, 'media', folder, prefix), { recursive: true });
	await writeFile(join(root, 'media/objects', prefix, sha256), bytes);
	const meta = { sha256, size: bytes.length, type: 'image/png', source: '시험이 만든 단색 그림' };
	await writeFile(join(root, 'media/meta', prefix, `${sha256}.json`), `${JSON.stringify(meta)}\n`);
}

async function putDeck(root: string, id: string, height: number, segments: Segment[], theme = 'default'): Promise<void> {
	const deck = {
		v: 1,
		id,
		title: id,
		canvas: { w: 1280, h: height },
		theme,
		segments: segments.map(({ scene, props, beats }, i) => ({
			id: `s${i + 1}`,
			scene,
			sceneVersion: 1,
			seed: i + 1,
			props,
			beats: beats.map((at) => ({ at }))
		}))
	};
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), `${JSON.stringify(deck, null, 2)}\n`);
}

/** 시험의 덱과 그 덱이 쓰는 그림을 모두 내용 폴더 root 에 써 넣는다 */
export async function writeEffectDecks(root: string): Promise<void> {
	await putMedia(root, WIDE);
	await putMedia(root, SQUARE);
	for (const height of CANVASES) {
		await putDeck(root, `rewind-${height}`, height, REWIND);
		await putDeck(root, `pictures-${height}`, height, PICTURES);
		await putDeck(root, `lines-${height}`, height, LINES);
		await putDeck(root, `uneven-${height}`, height, UNEVEN);
		await putDeck(root, `ahead-${height}`, height, AHEAD);
		for (const theme of THEMES) {
			await putDeck(root, `spill-${theme}-${height}`, height, SPILL, theme);
			await putDeck(root, `snug-${theme}-${height}`, height, snug(theme), theme);
		}
	}
	for (const theme of THEMES) await putDeck(root, `plain-${theme}`, 720, PLAIN, theme);
	const unread = comparison(picture('0'.repeat(64), '없는 그림'), RIGHT_PICTURE);
	await putDeck(root, 'unread-comparison', 720, [{ scene: 'comparison', props: unread, beats: [] }]);
}
