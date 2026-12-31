import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { measurePdf } from '../../src/slices/references/measure.server.ts';
import { extractPdf } from '../../src/slices/references/pdf.server.ts';
import { chartTitle, colors, date, deckTitle, makeDeck } from './library/deck.ts';
import { makeVideo } from './library/video.ts';

const source = fileURLToPath(new URL('../../examples/content', import.meta.url));
const content = process.argv[2] ? resolve(process.argv[2]) : source;
const pdfPath = process.argv[3] ? resolve(process.argv[3]) :
	fileURLToPath(new URL('./library/cellular-automata.pdf', import.meta.url));

const RULE30 = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
const RULE90 = 'fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946';
const LIFE = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const key = (hash: string) => join(hash.slice(0, 2), hash);
const rule = (hash: string) => readFile(join(source, 'media/objects', key(hash)));
const json = (value: unknown) => JSON.stringify(value, null, '\t') + '\n';
const save = async (path: string, bytes: string | Uint8Array) => {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, bytes);
};
const library = (path: string, value: unknown) => save(join(content, 'library', path + '.json'), json(value));

async function media(bytes: Uint8Array, type: string, description: string) {
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	const object = join(content, 'media/objects', key(sha256));
	const existing = await readFile(object).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return null;
		throw error;
	});
	if (existing?.equals(bytes) === false) throw new Error(`매체 해시가 파일 바이트와 다릅니다. ${sha256}`);
	if (existing === null) await save(object, bytes);
	await save(join(content, 'media/meta', key(sha256) + '.json'),
		json({ sha256, size: bytes.length, type, source: description }));
	return `media:${sha256}`;
}

async function captureSite() {
	const browser = await chromium.launch({ channel: 'chrome' });
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
		await page.goto(new URL('./library/site.html', import.meta.url).href);
		await page.evaluate(async () => {
			await document.fonts.ready;
			await Promise.all(Array.from(document.images, (image) => image.decode()));
		});
		return await page.screenshot({ animations: 'disabled' });
	} finally {
		await browser.close();
	}
}

/** 덱이 쓰는 생명 게임 영상의 첫 세대. 영상은 make-media.sh 가 만든 것을 그대로 쓴다. 칸의 색은 둘이라 압축 잡음을 색표로 덜어 낸다. */
const firstFrame = () => sharp(execFileSync('ffmpeg', [
	'-hide_banner', '-loglevel', 'error', '-nostdin', '-i', join(source, 'media/objects', key(LIFE)),
	'-frames:v', '1', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'
])).png({ palette: true, colours: 8, dither: 0 }).toBuffer();

const collected = (how: string) => ({ at: date, how });
const rights = { note: '발표 허브에서 직접 만든 공개 자료' };
const common = { v: 1, rights };
const deckId = 'deck-cellular-automata', siteId = 'site-cellular-patterns';
const setId = 'reading-patterns';
const pageNotes = [
	'표지에서 출발점과 비교 대상을 한 문장씩 보여 준다.',
	'왼쪽에서 오른쪽으로 현재의 세 칸을 읽고, 아래에서 다음 칸을 확인한다.',
	'같은 크기의 두 그림을 나란히 읽어 좌우 대칭과 빈 공간을 견준다.',
	'가로축에서 세대를 찾고 세로축에서 켜진 칸 수를 읽는다. 오른쪽에서 두 계열의 색을 확인한다.'
];

const pdf = await makeDeck(await rule(RULE30), await rule(RULE90));
const rendered = await extractPdf(pdf);
const measured = await measurePdf(rendered);
if (!measured.measurements.layout?.title || measured.measurements.chart?.lines?.length !== 2 ||
	!rendered.extraction.pages[3]?.texts.some(({ text }) => text === chartTitle)) {
	throw new Error('PDF에서 네 번째 쪽의 제목과 두 차트 계열을 읽지 못했습니다.');
}
await save(pdfPath, pdf);

const pages = [];
for (const [i, { width, height, texts }] of rendered.extraction.pages.entries()) {
	const caption = `${deckTitle} ${i + 1}쪽`;
	const image = await media(rendered.pngs[i], 'image/png', caption);
	const overlay = await media(measured.overlays[i], 'image/png', `${caption} 계측 확인 그림`);
	pages.push({
		image, overlay, width, height,
		text: texts.map(({ text }) => text).join(' '),
		note: pageNotes[i], ...measured.pages[i]
	});
}

const site = await media(await captureSite(), 'image/png', '같은 시작, 다른 규칙 웹 페이지 캡처');
const { video, poster } = await makeVideo();
const recording = await media(video, 'video/mp4', '글라이더를 같은 좌표에서 3초 동안 관찰한 생명 게임 영상');
const still = await media(poster, 'image/png', '글라이더의 첫 세대');
const board = `media:${LIFE}`, boardStill = await media(await firstFrame(), 'image/png', '무작위로 시작한 생명 게임의 첫 세대');
/** 두 계열을 나누는 파랑과 주황, 그 옆의 글자색. 발표 PDF에서 잰 값의 자리로 고른다. */
const chosen = [colors.ink, colors.blue, colors.orange];
const measuredColors = measured.measurements.palette?.map(({ color }) => color.value) ?? [];
if (chosen.some((color) => !measuredColors.includes(color))) throw new Error('PDF에서 잰 색에 글자색과 두 계열의 색이 없습니다.');
const picture30 = `media:${RULE30}`, picture90 = `media:${RULE90}`;
const items = [
	{
		...common, id: deckId, kind: 'deck', title: deckTitle, favorite: true,
		collected: collected('직접 제작한 발표 PDF의 쪽별 추출과 측정'), tags: ['발표 구성', '세포 자동자'],
		media: pages.flatMap(({ image, overlay }) => [image, overlay]),
		notes: '한 칸에서 출발해 규칙, 무늬, 세대별 칸 수의 순서로 살펴본다.',
		detail: { pages, measurements: measured.measurements }
	},
	{
		...common, id: siteId, kind: 'site', title: '같은 시작, 다른 규칙',
		collected: collected('직접 제작한 웹 페이지 캡처'), tags: ['읽기 순서', '세포 자동자'],
		media: [site], notes: '한 줄의 도입 뒤 같은 폭으로 두 무늬를 놓았다.',
		detail: { captures: [site], colors: [colors.paper, colors.ink, colors.blue, colors.surface], fonts: ['Pretendard'] }
	},
	{
		...common, id: 'effect-life', kind: 'effect', title: '생명 게임의 세대 전환',
		collected: collected('격자에 직접 그린 글라이더의 0~8세대'), tags: ['움직임', '세포 자동자'],
		media: [still, recording],
		detail: { captures: [still], recording, clip: { from: 0, to: 3 },
			action: '같은 격자에서 글라이더가 오른쪽 아래로 옮겨 간다.', use: '연속하는 세대의 칸 위치를 비교할 때' }
	},
	{
		...common, id: 'taste-rule-30', kind: 'taste', title: '규칙 30의 비대칭무늬', from: siteId,
		collected: collected('같은 시작, 다른 규칙에서 규칙 30의 읽기 순서를 옮김'), tags: ['읽기 순서', '세포 자동자'],
		media: [picture30], detail: { folder: 'library/taste/rule-30', pieces: ['neighborhood', 'generations'] }
	},
	{
		...common, id: 'asset-rule-90', kind: 'asset', title: '규칙 90의 반복무늬', from: deckId,
		collected: collected('발표 3쪽이 사용하는 규칙 90 원본 그림'), tags: ['이미지', '세포 자동자'],
		media: [picture90], detail: { kind: 'image', value: picture90 }
	},
	{
		...common, id: 'effect-life-board', kind: 'effect', title: '무작위로 시작한 생명 게임',
		collected: collected('scripts/examples/make-media.sh로 계산해 만든 2초 영상'), tags: ['움직임', '세포 자동자'],
		media: [boardStill, board],
		detail: { captures: [boardStill], recording: board, clip: { from: 0, to: 2 },
			action: '무작위로 켠 칸이 모이고 흩어진다.', use: '규칙이 되풀이되는 모습을 글 옆에서 보여 줄 때' }
	},
	{
		...common, id: 'asset-life-board', kind: 'asset', title: '생명 게임 2초 영상', from: 'effect-life-board',
		collected: collected('발표에서 재생하는 생명 게임 원본 영상'), tags: ['영상', '세포 자동자'],
		media: [board], detail: { kind: 'video', value: board }
	},
	{
		...common, id: 'asset-two-rules-colors', kind: 'asset', title: '두 규칙을 나누는 색', from: deckId,
		collected: collected('발표 PDF에서 잰 글자색과 차트 두 계열의 색'), tags: ['색', '세포 자동자'],
		media: [], detail: { kind: 'palette', value: chosen }
	},
	{
		v: 1, rights: { note: '서체 이름만 적었다. 글꼴 파일은 SIL Open Font License 1.1을 따른다.', license: 'OFL-1.1' },
		id: 'asset-pretendard', kind: 'asset', title: '한글과 숫자를 함께 쓰는 서체', from: siteId,
		collected: collected('직접 제작한 웹 페이지에서 읽은 서체 이름'), tags: ['서체'],
		media: [], detail: { kind: 'font', value: 'Pretendard' }
	}
];
for (const item of items) await library('items/' + item.id, item);

await library('sets/' + setId, {
	v: 1, id: setId, name: '규칙을 한눈에 보여 주는 화면',
	about: [
		['독자', '세포 자동자를 처음 접하는 발표 청중'],
		['첫 5초', '표제에서 변화의 대상을 찾고 같은 자리의 그림을 견준다.'],
		['와우', '가운데 한 칸에서 출발해 여러 크기의 삼각형이 반복된다.']
	],
	members: [
		{ item: deckId, piece: 'page-4', note: '먼저 제목을 읽고 축과 두 계열을 따라간다.' },
		{ item: siteId, note: '도입 한 줄을 읽고 같은 높이의 두 그림을 견준다.' },
		{ item: 'effect-life', note: '눈을 같은 격자에 두면 다음 세대의 이동을 찾기 쉽다.' },
		{ item: 'taste-rule-30', piece: 'generations', note: '그림 위에서 아래로 한 줄씩 읽는다.' },
		{ item: 'asset-rule-90', note: '마지막으로 빈 삼각형의 반복을 자세히 본다.' }
	],
	created: collected('규칙과 다음 상태의 관계를 읽는 순서로 엮음')
});
await library('statements/ordered', {
	v: 1, id: 'ordered', text: '표지에는 어느 변화까지 살펴볼지 먼저 적는다.',
	basis: 'said', from: '발표 작성자 설명. 표지에서 출발점과 비교 대상을 알린다.',
	scope: setId, state: 'confirmed'
});
await library('statements/image', {
	v: 1, id: 'image', text: '차트에서 먼저 읽을 비교 대상을 표제에 적으면 눈이 축으로 이어진다.',
	basis: 'guess', from: deckId, scope: setId, state: 'open'
});
await library('reasons', { v: 1, like: ['읽기 순서', '여백', '그림'], dislike: ['정보 밀도', '가독성', '움직임'] });
