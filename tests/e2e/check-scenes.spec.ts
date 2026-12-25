import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { THEME_CONTRACT } from '../../src/scene-kit/core.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration } from '../../src/slices/stage-build/index.server.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';
import { addFixtureScene, copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { checkScenes, editScene, hubCheck, linkContent, type Run } from '../helpers/hub-commands.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';
import { copySkillContent, skillsWithExamples, skillTsconfigs } from '../helpers/skill-content.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

// 그려 보는 장면 검사. 명령(pnpm check:scenes)과 내용 폴더의 검사(.hub/check)를 프로세스로 돌려 종료 코드와 출력을 본다.
// 검사가 스스로 Chrome 을 띄워 그리므로 시험의 page 는 쓰지 않고, chrome 프로젝트에서만 돈다.
// 한 번 돌리는 데 빌드와 그리기가 들어 오래 걸려 복사본마다 명령을 한 번씩만 돌려 여러 시험이 그 결과를 함께 읽는다.
// 장면마다 찾은 것이 따로 적히므로, 걸리는 장면을 한 복사본에 모아도 장면마다 제 규칙으로만 걸리는지를 볼 수 있다.
// 기다림은 프로세스가 끝나는 것뿐이다. 고정 시간을 기다리지 않는다.

test.beforeEach(({ browserName }, info) => {
	test.skip(info.project.name !== 'chrome', `그려 보는 검사는 Chrome 으로 그린다(${browserName} 프로젝트에서는 돌리지 않는다)`);
	// 빌드와 그리기를 끝까지 기다리는 한도다
	test.setTimeout(300_000);
});

const cleanups: (() => Promise<void>)[] = [];
test.afterAll(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

/** 처음 부를 때 한 번만 만들고, 그 뒤로는 같은 것을 돌려준다 */
const once = <T>(make: () => Promise<T>): (() => Promise<T>) => {
	let made: Promise<T> | undefined;
	return () => (made ??= make());
};

const GOOD_SCENES = [
	'clip-cards',
	'clip-titles',
	'css-motion',
	'edge-bleed',
	'edge-box',
	'edge-label',
	'edge-normal',
	'hidden-measure',
	'hidden-note',
	'lazy-card',
	'lerp-card',
	'media-card',
	'named-marks',
	'progress-part',
	'sample-card',
	'small-title',
	'srcset-card',
	'svg-board',
	'tail-clip',
	'zoom-cards'
];
const HUB_SCENES = ['big-number', 'chart', 'comparison', 'free-layout', 'full-image', 'key-question', 'pan-board', 'placeholder', 'section', 'timeline', 'title', 'two-column'];
const PROBE_HEX = PROBE_IMAGE.slice('media:'.length);
const MISSING_REF = `media:${'0'.repeat(64)}`;

/** 복사본에 장면 하나를 쓴다. 칸 선언이 없고 미리보기가 빈 객체인 장면이다 */
async function writeScene(root: string, id: string, svelte: string): Promise<void> {
	const dir = join(root, 'scenes', id);
	await mkdir(dir, { recursive: true });
	await writeFile(
		join(dir, 'scene.ts'),
		`import { defineScene } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: {} });\n`
	);
	await writeFile(join(dir, 'preview.json'), '{}\n');
	await writeFile(join(dir, 'Scene.svelte'), svelte);
}

/** 캔버스보다 작은 상자 하나가 장면의 전부다. 캔버스 안에 있으니 넘침이 아니다 */
const SMALL_TITLE = '<h1 style="margin:0;width:600px;height:100px;font-size:40px;line-height:80px">제목</h1>\n';

/** 200px 글자 한 줄이 장면의 전부다. macOS 의 Chrome 은 약 162px 보다 큰 글자를 GPU 래스터로 그리면 다시 그릴 때마다 가장자리가 달라진다 */
const LARGE_TITLE = '<h1 style="margin:80px;font-size:200px;line-height:300px">60% 가나</h1>\n';

/** 200px 글자 두 줄을 2D 캔버스에 그린다. 캔버스는 문서의 래스터와 따로 GPU 로 그려져, 끄는 실행 옵션도 따로다 */
const LARGE_CANVAS = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas, progress }: SceneInput = $props();
	let board: HTMLCanvasElement;

	// 저작 안내의 예제처럼 그릴 때마다 캔버스를 새로 잡는다
	$effect(() => {
		board.width = canvas.width;
		board.height = canvas.height;
		const context = board.getContext('2d');
		if (context === null) return;
		context.font = '700 200px sans-serif';
		context.fillText('60% 가나', 80 + 40 * progress, 300);
		context.fillText('87% 다라', 80 + 40 * progress, 600);
	});
</script>

<canvas bind:this={board} style="display:block"></canvas>
`;

/** SVG 하나가 장면의 전부다 */
const SVG_BOARD = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<svg width={canvas.width} height={canvas.height}><rect width="80" height="80" x="40" y="40" fill="#e63946" /></svg>
`;

/** 보이는 판 밖에 글 너비를 재려고 숨겨 둔 글(visibility: hidden)이 있다. 보이지 않으니 넘침이 아니다 */
const HIDDEN_MEASURE = `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<article style:width="{canvas.width}px" style:height="{canvas.height}px">제목</article>
<span style="position:absolute;left:-2000px;top:0;visibility:hidden;white-space:nowrap;font-size:48px">제목의 너비</span>
`;

/**
 * 캔버스를 채우는 바탕 위, 캔버스 위 끝에 붙인 제목. top 은 제목 상자의 위, words 는 제목의 글이다. 글 속 인라인 조각(<span>)의
 * 글자 상자가 줄 상자보다 조금 위로 나가도 글자는 잘리지 않는다
 */
const edgeTitle = (top: number, words: string): string =>
	`<div style="position:absolute;inset:0;background:white"></div>\n<h1 style="position:absolute;top:${top}px;left:64px;margin:0;font-size:64px;line-height:70.4px">${words}</h1>\n`;
const NAVY_WORDS = '<span style="color:navy">기온 변화</span>와 에너지 수요';

/**
 * 글이 다 보이는 제목 넷. 자르지 않는 상자(overflow: visible)에 위 안여백을 둔 제목, 그리고 세로로 잘라 내는 상자 셋: 줄 높이에 맞춘
 * 상자, 위 안여백 아래로 줄이 다 드는 상자, 높이를 글에 맡기고 줄 높이를 정하지 않은(normal) 큰 글자의 두 줄 글. normal 의 줄 높이는
 * 글꼴이 정해 글자 크기의 1.2 배보다 낮을 수 있다(글자 100px 에 119px). 그리고 높이를 글에 맡기고 90° 돌린 세로축 이름표
 */
const CLIP_TITLES = `<article class="board">
	<div class="open">가나다 ABC gj</div>
	<div class="fit">가나다 ABC gj</div>
	<div class="room">가나다 ABC gj</div>
	<p class="auto">두 줄로 접히는 큰 글</p>
	<p class="turned">세로로 돌린 축 이름</p>
</article>

<style>
	.board {
		position: relative;
		display: grid;
		gap: 32px;
		justify-items: start;
		padding: 48px 64px;
	}

	.open {
		height: 48px;
		padding-top: 24px;
		font-size: 60px;
		line-height: 72px;
	}

	.fit {
		height: 70.4px;
		overflow: hidden;
		font-size: 64px;
		line-height: 70.4px;
	}

	.room {
		height: 72px;
		padding-top: 24px;
		overflow: hidden;
		font-size: 60px;
		line-height: 72px;
	}

	.auto {
		width: 760px;
		margin: 0;
		overflow: hidden;
		font-size: 100px;
	}

	.turned {
		position: absolute;
		top: 300px;
		left: 900px;
		width: 300px;
		margin: 0;
		overflow: hidden;
		font-size: 40px;
		transform: rotate(90deg);
	}
</style>
`;
/**
 * 글이 다 보이는 잘라 내는 카드 다섯. 큰 수 옆에 작은 단위를 둔 한 줄(.metric), 글 아래 가장자리에 걸친 장식이 10px 잘리는 높이를
 * 정한 카드(.marked)와 높이를 글에 맡긴 카드(.under), overflow: clip 에 아래 안여백을 두어 글이 그 안여백까지 드는 카드(.padded),
 * 그리고 조금 기울인 수 카드(.tilted)
 */
const CLIP_CARDS = `<article class="board">
	<div class="metric">24<span>시간</span></div>
	<div class="marked">서울의 기온<i></i></div>
	<div class="under">서울의 기온<i></i></div>
	<div class="padded">가나다 ABC gj</div>
	<div class="metric tilted">24<span>시간</span></div>
</article>

<style>
	.board {
		display: grid;
		gap: 40px;
		justify-items: start;
		padding: 48px 64px;
	}

	.board > div {
		width: 400px;
		border-radius: 12px;
	}

	.metric {
		overflow: hidden;
		font-size: 64px;
		line-height: 1.2;
	}

	.metric span {
		font-size: 20px;
	}

	.marked,
	.under {
		position: relative;
		overflow: hidden;
		font-size: 48px;
	}

	.marked {
		height: 100px;
	}

	i {
		position: absolute;
		left: 0;
		width: 100%;
		height: 20px;
		background: navy;
	}

	.marked i {
		top: 90px;
	}

	.under i {
		bottom: -10px;
	}

	.padded {
		height: 50px;
		padding-bottom: 20px;
		overflow: clip;
		font-size: 48px;
	}

	.tilted {
		transform: rotate(-4deg);
	}
</style>
`;

/**
 * 글이 잘리는 잘라 내는 상자 여섯. 앞에 놓인 88px 블록이 줄을 밀어 낸 100px 카드(.pushed), 줄 120px 인 조각을 둔 40px 상자
 * (.tall-run), 96px 글자의 조각을 둔 40px 상자(.big-run), overflow: clip 에 높이 12px·아래 안여백 24px 인 상자(.short), 그리고
 * 48px 줄 둘을 48px 상자에 넣고 90° 돌린 상자(.turned)와 0.4 배로 줄인 상자(.shrunk)
 */
const CUT_CARDS = `<article class="board">
	<div class="pushed"><div class="bar"></div>서울의 기온</div>
	<div class="tall-run"><span>기온 변화</span></div>
	<div class="big-run"><span>기온 변화</span></div>
	<div class="short">가나다 ABC gj</div>
	<div class="two turned">가나다<br />라마바</div>
	<div class="two shrunk">가나다<br />라마바</div>
</article>

<style>
	.board {
		position: relative;
		display: grid;
		gap: 40px;
		justify-items: start;
		padding: 48px 64px;
	}

	.board > div {
		width: 400px;
	}

	.pushed {
		height: 100px;
		overflow: hidden;
		border-radius: 12px;
		font-size: 32px;
		line-height: 40px;
	}

	.bar {
		height: 88px;
		background: navy;
	}

	.tall-run {
		height: 40px;
		overflow: hidden;
		font-size: 24px;
		line-height: 32px;
	}

	.tall-run span {
		line-height: 120px;
	}

	.big-run {
		height: 40px;
		overflow: hidden;
		font-size: 24px;
		line-height: 1.2;
	}

	.big-run span {
		font-size: 96px;
	}

	.short {
		height: 12px;
		padding-bottom: 24px;
		overflow: clip;
		font-size: 48px;
	}

	.two {
		position: absolute;
		left: 720px;
		height: 48px;
		overflow: hidden;
		font-size: 40px;
		line-height: 48px;
	}

	.turned {
		top: 300px;
		transform: rotate(90deg);
	}

	.shrunk {
		top: 600px;
		transform: scale(0.4);
	}
</style>
`;

/**
 * 캔버스 위로 글자가 잘리는 글 속 인라인 조각 셋. 무대가 내준 상자에 바로 둔 96px 글자·줄 48px 의 조각(.bare), 줄 56px 블록 안의
 * 112px 글자의 조각(.big), 캔버스 위로 40px 올려 숨긴 상자 안에서 다시 보이게 한 조각(.revived)
 */
const EDGE_RUNS = `<span class="bare" style="font-size:96px;line-height:48px">기온</span>
<div style="position:absolute;top:0;left:400px;font-size:48px;line-height:56px"><span class="big" style="font-size:112px">변화</span></div>
<div style="position:absolute;top:-40px;left:900px;visibility:hidden;font-size:48px"><span class="revived" style="visibility:visible">수요</span></div>
`;

/** 가장 바깥에 캔버스를 덮으며 자르는 상자를 둔 장면. 그 안의 상자는 [이름, 자리와 꾸밈, 내용]마다 하나다 */
const framed = (boxes: readonly (readonly [name: string, style: string, inside: string])[]): string => `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<main style="position:relative;overflow:hidden;width:{canvas.width}px;height:{canvas.height}px;font-size:40px;line-height:56px;white-space:nowrap">
${boxes.map(([name, style, inside]) => `\t<div class="${name}" style="position:absolute;${style}">${inside}</div>\n`).join('')}</main>
`;

/**
 * 캔버스 가장자리에 걸려 일부만 보이는 글 여덟. 오른쪽으로 나간 한 줄(.right), 첫 줄만 보이고 둘째 줄은 캔버스 아래에 있는 두 줄
 * (.below), 흐리게 보이는 글(.faint), 캔버스 밖으로 나간 카드 안의 글(.card), 폭이 0 인 자리에 걸어 둔 이름표(.label), 위로 나간 90°
 * 돌린 글(.turned), 캔버스를 덮으며 자르는 상자를 한 겹 더 두른 글(.inner), 자리를 정하지 않아 글을 자르지 못하는 상자 안의 글(.loose)
 */
const EDGE_CUTS = framed([
	['right', 'top:80px;left:1200px', '기온 변화와 수요'],
	['below', 'bottom:-56px;left:80px', '첫째 줄<br />둘째 줄'],
	['faint', 'top:200px;left:-60px;opacity:0.4', '기온 변화'],
	['card', 'top:320px;left:1100px;width:400px;height:80px;overflow:hidden;border-radius:12px', '기온 변화와 수요'],
	['label', 'top:440px;left:1240px;width:0', '이름표'],
	['turned', 'top:-20px;left:600px;rotate:90deg', '기온 변화'],
	['layer', 'inset:0;overflow:hidden', '<div class="inner" style="position:absolute;top:520px;left:1200px">기온 변화와 수요</div>'],
	['stand', 'top:600px;left:0', '<div style="overflow:hidden;width:200px;height:20px"><div class="loose" style="position:absolute;top:0;left:-60px">기온 변화</div></div>']
]);

/**
 * 캔버스 가장자리에 걸치거나 밖에 있어도 통과하는 것들. 밖에서 기다리는 글(.waiting), 투명해서 보이지 않는 글(.unseen)과 투명한 상자
 * 안의 글(.veiled), 따로 둔 자르는 상자(.ticker)나 clip-path(.cutout)로 일부러 잘라 보이는 글, 도형(.dot), 뒤의 빈칸만 나간 글(.blanks),
 * 가장자리에 붙인 글(.top, .side). 위 끝에 붙인 제목은 글자 상자가 줄 상자보다 커서 위로 조금 나가지만 글자는 잘리지 않는다. 1 배나 0 도로
 * 적은 변형(.same, .still), 좁은 줄 높이(.tight), 90° 돌린 이름표(.spun), 세로쓰기(.tall)로 붙인 글도 같다
 */
const EDGE_BLEED = framed([
	['waiting', 'top:80px;left:1400px', '기온 변화와 수요'],
	['unseen', 'top:160px;left:1200px;opacity:0', '기온 변화와 수요'],
	['veiled', 'top:240px;left:1200px;opacity:0', '<span>기온 변화와 수요</span>'],
	['ticker', 'top:320px;left:0;right:0;height:56px;overflow:hidden', '<div style="position:absolute;left:1200px">기온 변화와 수요</div>'],
	['cutout', 'top:560px;left:-200px;clip-path:inset(0 0 0 200px)', '기온 변화와 수요의 관계'],
	['dot', 'top:400px;left:1200px;width:200px;height:200px;border-radius:50%;background:navy', ''],
	['blanks', 'top:480px;left:1000px;white-space:pre', "합계 12{' '.repeat(60)}"],
	['top', 'top:0;left:80px;font-size:64px;line-height:1.1', '기온 변화'],
	['same', 'top:0;left:480px;font-size:64px;line-height:1.1;scale:1', '기온 변화'],
	['still', 'top:0;left:880px;font-size:64px;line-height:1.1;rotate:0deg', '기온 변화'],
	['side', 'top:640px;right:0', '기온 변화'],
	['tight', 'bottom:0;left:480px;font-size:96px;line-height:0.9', 'DEMAND'],
	['spun', 'top:120px;left:0;font-size:64px;line-height:1;transform:rotate(-90deg) translateX(-100%);transform-origin:left top', 'Revenue'],
	['tall', 'top:120px;right:-4px;font-size:64px;line-height:1.2;writing-mode:vertical-rl', 'Revenue']
]);

/** 줄 높이가 글자 크기와 같은(64px) 너비 400px 의 잘라 내는 상자 */
const TIGHT_CLIP = 'width:400px;overflow:hidden;font-size:64px;line-height:1';

/** 줄 높이 48px 의 두 줄을 둔 너비 400px 의 잘라 내는 상자. 두 줄은 96px 를 쓴다 */
const TWO_LINES = 'width:400px;overflow:hidden;font-size:40px;line-height:48px';

/**
 * 글자 64px·줄 48px 의 한 줄을 위 안여백 16px 아래에 둔 높이 100px 의 잘라 내는 상자. 글자가 줄보다 위아래로 8px 씩 커서, 위
 * 안여백이 없으면 글자의 위가 잘린다. 남은 84px 에 한 줄(64px)은 들고, 두 줄(글자 둘의 128px)은 들지 않는다
 */
const ONE_LINE = 'box-sizing:border-box;height:100px;padding-top:16px;overflow:hidden;font-size:64px;line-height:48px';

/** 글자 40px 의 한 줄을 둔 너비 400px 의 잘라 내는 상자를 조금 돌린 것. 높이와 줄 높이는 쓰는 쪽이 정한다 */
const TILTED_LINE = 'width:400px;overflow:hidden;font-size:40px;rotate:-10deg';

/**
 * 확대·축소(zoom)하거나 변형한 잘라 내는 카드 일곱. 0.75 배로 줄인 카드(.small), 16px 테두리를 두르고 0.5 배로 줄인 카드(.framed),
 * 2 배로 키우고 변형으로 0.4 배로 줄인 두 줄을 96px 에 담은 카드(.fitted). 다음 둘은 조각 둘을 띄워 둔 한 줄을 10도 돌린 카드다:
 * 2 배로 키운 카드(.spun, 조각의 가운데가 100px 떨어져 화면에서 35px 쯤 어긋난다)와 키우지 않은 카드(.leaned, 200px 떨어져 같은
 * 만큼 어긋난다. 돌린 것은 그 카드를 담은 inline-block 조상이고 rotate 속성으로 돌렸다). 다음은 큰 수(56px)를 둔 한 줄을 68px 에
 * 담아 기울인 카드(.roomy)다. 끝은 줄(80px)을 글자(40px)의 두 배로 잡은 한 줄을 120px 에 담아 기울이고 글 조각을 8px 올린
 * 카드(.aired)다: 글자 크기만큼의 띠는 위 가장자리에서 12px 안쪽이고, 줄 높이만큼의 띠로 재면 8px 나간다. 글은 다 보인다
 */
const ZOOM_CARDS = `<div class="small" style="position:absolute;top:40px;left:40px;${TIGHT_CLIP};zoom:0.75">기온 변화</div>
<div class="framed" style="position:absolute;top:320px;left:80px;${TIGHT_CLIP};zoom:0.5;border:16px solid navy">기온 변화</div>
<div class="fitted" style="position:absolute;top:200px;left:200px;height:96px;${TWO_LINES};zoom:2;transform:scale(0.4)">가나다<br/>라마바</div>
<div class="spun" style="position:absolute;top:30px;left:320px;width:300px;${ONE_LINE};zoom:2;transform:rotate(10deg)">기<span style="margin-left:36px">온</span></div>
<div style="position:absolute;top:560px;left:40px"><div style="display:inline-block;rotate:10deg"><div class="leaned" style="width:400px;${ONE_LINE}">기<span style="margin-left:136px">온</span></div></div></div>
<div class="roomy" style="position:absolute;top:580px;left:860px;height:68px;${TILTED_LINE};line-height:1.2">오늘 기온 <span style="font-size:56px">28℃</span></div>
<div class="aired" style="position:absolute;top:400px;left:860px;height:120px;${TILTED_LINE};line-height:80px"><span style="position:relative;top:-8px">기온</span></div>
`;

/** 변형이 걸리지 않는 조상(display 가 kind)에 scale 을 적고 그 안에 두 줄(96px)을 78px 에 둔 상자(.name) */
const unturnedParent = (name: string, kind: string, top: number): string =>
	`<div style="position:absolute;top:${top}px;left:440px;width:400px"><div style="display:${kind};scale:3;transform-origin:top left"><div class="${name}" style="height:78px;${TWO_LINES}">가나다<br/>라마바</div></div></div>`;

/**
 * 확대·축소(zoom)하거나 변형한 글이 잘리는 잘라 내는 상자들. 높이 50px 를 2 배로 키운 상자(.crop), 2 배로 키운 조상 안의 높이
 * 50px 상자(.ancestor), 글 조각만 2 배로 키운 높이 100px 상자(.span). 키운 64px 글자(128px)는 100px 에 들지 않는다. 다음 셋은
 * 두 줄(96px)을 78px 에 둔 돌리거나 늘인 상자다: 2 배로 키우고 변형으로 0.4 배로 줄인 상자(.turned, 화면의 두 줄은 38.4px
 * 떨어진다), 0.4 배로 줄이고 조금 돌린 상자(.shrunk)와 scale 속성으로만 0.4 배로 줄인 상자(.scaled, 둘 다 19px 쯤 떨어진다).
 * 다음 다섯은 변형이 걸리지 않는 조상 안의 같은 두 줄이다: 상자를 만들지 않는 조상(display: contents)에 scale 을 적은 상자
 * (.boxless), 글 속 인라인 조상에 적은 상자(.inlined), 줄을 따라 놓이는 다른 조상(inline list-item, ruby, ruby-text)에 적은 상자
 * (.listed, .rubied, .glossed). 화면의 두 줄은 줄 높이 그대로 48px 떨어진다. 끝의 셋은 한 줄이 잘리는 돌린 상자다: 큰 수(56px)가
 * 48px 상자의 아래로 잘리는 상자(.bignum), 아래로 15px 옮긴 조각이 잘리는 상자(.sunk), 글자(64px)가 줄(48px)보다 커 위 안여백
 * 없는 상자의 위로 잘리는 상자(.topped, scale 속성으로 줄이고 돌렸다)
 */
const ZOOM_CUTS = `<div class="crop" style="position:absolute;top:20px;left:20px;height:50px;${TIGHT_CLIP};zoom:2">가나다 ABC gj</div>
<div style="position:absolute;top:160px;left:20px;zoom:2"><div class="ancestor" style="height:50px;${TIGHT_CLIP}">가나다 ABC gj</div></div>
<div class="span" style="position:absolute;top:480px;left:40px;height:100px;${TIGHT_CLIP}"><span style="zoom:2">기온</span></div>
<div class="turned" style="position:absolute;top:100px;left:100px;height:78px;${TWO_LINES};zoom:2;transform:scale(0.4)">가나다<br/>라마바</div>
<div class="shrunk" style="position:absolute;top:1300px;left:2000px;height:78px;${TWO_LINES};zoom:0.4;transform:rotate(3deg)">가나다<br/>라마바</div>
<div class="scaled" style="position:absolute;top:600px;left:700px;height:78px;${TWO_LINES};scale:0.4">가나다<br/>라마바</div>
<div style="display:contents;scale:3"><div class="boxless" style="position:absolute;top:150px;left:860px;height:78px;${TWO_LINES}">가나다<br/>라마바</div></div>
<span style="scale:3"><div class="inlined" style="position:absolute;top:600px;left:40px;height:78px;${TWO_LINES}">가나다<br/>라마바</div></span>
${unturnedParent('listed', 'inline list-item', 320)}
${unturnedParent('rubied', 'ruby', 440)}
${unturnedParent('glossed', 'ruby-text', 560)}
<div class="bignum" style="position:absolute;top:250px;left:860px;height:48px;${TILTED_LINE};line-height:1.2">오늘 기온 <span style="font-size:56px">28℃</span></div>
<div class="sunk" style="position:absolute;top:380px;left:860px;height:48px;${TILTED_LINE};line-height:48px">오늘 기온 <span style="position:relative;top:15px">28℃</span></div>
<div class="topped" style="position:absolute;top:470px;left:880px;width:300px;height:100px;overflow:hidden;font-size:64px;line-height:48px;scale:0.8;rotate:10deg">기온</div>
`;

/**
 * 그림 하나를 둔 장면. 미리보기는 시험용 매체의 그림을 가리킨다. img 는 그 그림의 태그다(주소는 {image}). kit 은 scene-kit 에서 더
 * 불러올 이름, script 는 <script> 끝에 더할 줄이다
 */
async function writeImageScene(root: string, id: string, img: string, kit = '', script = ''): Promise<void> {
	const dir = join(root, 'scenes', id);
	await mkdir(dir, { recursive: true });
	await writeFile(
		join(dir, 'scene.ts'),
		`import { defineScene, media } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: { image: media({ label: '그림' }) } });\n`
	);
	await writeFile(join(dir, 'preview.json'), `${JSON.stringify({ image: PROBE_IMAGE })}\n`);
	await writeFile(
		join(dir, 'Scene.svelte'),
		`<script lang="ts">
	import { mediaUrl, ${kit}type SceneInput } from '@presentation-hub/scene-kit';

	let { props }: SceneInput = $props();

	const image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');
${script}</script>

${img}
`
	);
}

/**
 * 화면에 닿을 때 받는 그림(loading="lazy")이 받기를 마치거나(load) 받지 못할 때(error) 끝나는 준비 약속. 검사는 그런 그림을
 * 기다리지 않으므로, 장면이 준비로 기다리게 해 검사가 볼 때 그림이 늘 받기를 마친 상태가 되게 한다. 받지 못해도 약속을 끝내야
 * 검사가 그 그림의 깨짐을 본다
 */
const LAZY_HOLD = `
	const hold = useHold();
	let img: HTMLImageElement | undefined = $state();

	$effect(() => {
		const el = img;
		if (el !== undefined && !el.complete) {
			hold(
				new Promise<void>((resolve) => {
					const done = (): void => resolve();
					el.addEventListener('load', done, { once: true });
					el.addEventListener('error', done, { once: true });
				})
			);
		}
	});
`;

/** 그림을 srcset 으로만 둔 장면(srcset-card)과, 화면에 닿을 때 받는 그림을 받기를 마칠 때까지 준비로 기다리는 장면(lazy-card) */
async function writeImageScenes(root: string): Promise<void> {
	await writeImageScene(root, 'srcset-card', '<img srcset={image} alt="" width="240" height="240" />');
	await writeImageScene(root, 'lazy-card', '<img bind:this={img} src={image} loading="lazy" alt="" width="240" height="240" />', 'useHold, ', LAZY_HOLD);
}

/**
 * 영상 하나의 첫 프레임을 보이는 장면(tail-clip)과 그 영상을 복사본에 쓰고, 영상의 sha256 을 돌려준다. 영상은 색인(moov)이 파일 끝에
 * 있고 무대가 통째로 받는 크기(512 KiB)보다 크다. 화면 녹화와 여러 인코더의 MP4 가 이 꼴이다. Chrome 은 앞에서부터 받던 요청을 스스로
 * 끊고 끝의 색인을 따로 청한다. 영상 데이터와 색인 사이를 빈 상자(free)로 벌려도 프레임의 자리는 그대로라 같은 영상이다.
 * indexed 가 거짓이면 그 색인을 잘라 낸다. 앞부분은 같지만 읽지 못하는 영상이다
 */
async function writeClipScene(root: string, indexed: boolean): Promise<string> {
	const probe = PROBE_VIDEO.slice('media:'.length);
	const plain = join(root, 'plain.mp4');
	await promisify(execFile)('ffmpeg', ['-loglevel', 'error', '-i', join(root, 'media/objects', probe.slice(0, 2), probe), '-c', 'copy', '-f', 'mp4', plain]);
	const bytes = await readFile(plain);
	await rm(plain);
	const index = bytes.indexOf('moov') - 4;
	if (index < bytes.indexOf('mdat')) throw new Error('색인이 영상 데이터보다 앞에 있다');
	const gap = Buffer.alloc(1024 * 1024);
	gap.writeUInt32BE(gap.length, 0);
	gap.write('free', 4, 'latin1');
	const movie = Buffer.concat([bytes.subarray(0, index), gap, ...(indexed ? [bytes.subarray(index)] : [])]);
	const hash = createHash('sha256').update(movie).digest('hex');
	const head = hash.slice(0, 2);
	for (const folder of ['objects', 'meta']) await mkdir(join(root, 'media', folder, head), { recursive: true });
	await writeFile(join(root, 'media/objects', head, hash), movie);
	const meta = { sha256: hash, type: 'video/mp4', size: movie.length, source: '시험용 영상의 색인을 끝에 둔 것' };
	await writeFile(join(root, 'media/meta', head, `${hash}.json`), `${JSON.stringify(meta)}\n`);
	const dir = join(root, 'scenes/tail-clip');
	await mkdir(dir, { recursive: true });
	await writeFile(
		join(dir, 'scene.ts'),
		`import { defineScene, media } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: 'tail-clip', version: 1, name: 'tail-clip', kind: 'slide', props: { clip: media({ label: '영상' }) } });\n`
	);
	await writeFile(join(dir, 'preview.json'), `${JSON.stringify({ clip: `media:${hash}` })}\n`);
	await writeFile(
		join(dir, 'Scene.svelte'),
		`<script lang="ts">
	import { followClip, mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, mode }: SceneInput = $props();

	const hold = useHold();
	const src = $derived(typeof props.clip === 'string' ? mediaUrl(props.clip) : '');
	let video: HTMLVideoElement | null = $state(null);

	$effect(() => {
		if (video === null) return;
		const clip = followClip(video, src);
		hold(mediaReady(clip.read, mode).then(() => {}));
		return () => clip.stop();
	});
</script>

<video bind:this={video} muted playsinline preload="auto" width="640" height="360"></video>
`
	);
	return hash;
}

/**
 * 물체에 이름을 붙인 장면을 쓴다. draw 는 2D 캔버스에 그리는 줄, html 은 캔버스 위에 둔 요소다. 덱에는 제목과 값 셋이 있다.
 * 한 차례에 여러 번 그리는 장면처럼, 앞의 그림을 지우는 세 방법으로 지우고 다시 그린다
 */
async function writeNamedScene(root: string, id: string, draw: string, html: string): Promise<void> {
	await writeScene(
		root,
		id,
		`<script lang="ts">
	import { drawObject, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas, progress }: SceneInput<{ title: string; values: number[] }> = $props();
	let board: HTMLCanvasElement;

	$effect(() => {
		const context = board.getContext('2d');
		if (context === null) return;
		const box = (x: number, y: number, w: number, h: number) => (): void => context.fillRect(x, y, w, h);
		const draw = (): void => {
			context.fillStyle = '#1d3557';
${draw}
		};
		board.height = canvas.height;
		board.width = canvas.width;
		draw();
		context.clearRect(0, 0, board.width, board.height);
		draw();
		context.fillStyle = '#ffffff';
		context.fillRect(0, 0, board.width, board.height);
		draw();
	});
</script>

<canvas bind:this={board} style="display:block"></canvas>
${html}
`
	);
	const dir = join(root, 'scenes', id);
	await writeFile(
		join(dir, 'scene.ts'),
		`import { defineScene, list, number, text } from '@presentation-hub/scene-kit';\n\nexport default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: { title: text({ label: '제목' }), values: list(number({ label: '값' })) } });\n`
	);
	await writeFile(join(dir, 'preview.json'), `${JSON.stringify({ title: '달마다 쓴 전기', values: [30, 50, 40] })}\n`);
}

/**
 * 이름이 저마다 물체 하나를 가리키는 장면. 하나뿐인 물체는 번호 없이, 여럿인 것은 번호와 값으로 부르고, 막대 하나를 둘로 나눠 그린다.
 * 값은 진행도를 따라 자라므로 화면마다 다르다. 이름 없이 덱의 자리만 적은 제목과, 보이지 않아 보지 않는 틀린 이름표도 있다
 */
const NAMED_DRAW = `		drawObject(context, { name: '땅' }, box(80, 640, 900, 8));
		for (const [i, value] of props.values.entries()) {
			const grown = Math.round(value * progress);
			const label = { name: '막대', id: i + 1, data: { 값: grown }, from: \`/values/\${i}\` };
			drawObject(context, label, box(120 + 300 * i, 640 - 8 * grown, 160, 8 * grown));
			drawObject(context, { name: '막대', id: i + 1 }, box(120 + 300 * i, 632 - 8 * grown, 160, 6));
		}`;
const NAMED_HTML = `<h1 data-object-from="/title" style="position:absolute;top:40px;left:80px;margin:0;font-size:48px">{props.title}</h1>
{#each props.values as value, i (i)}
	<p data-object="칩" data-object-id={i + 1} data-object-from="/values/{i}" style="position:absolute;top:660px;left:{120 + 300 * i}px;margin:0;font-size:24px">{value}</p>
{/each}
<p data-object="칩" style="position:absolute;top:660px;left:1000px;margin:0;visibility:hidden">숨긴 칩</p>`;

/**
 * 이름이 틀린 장면. 캔버스에는 이름이 빈 바탕과 번호 없이 여러 번 붙인 이름이 처음부터 있고, 같은 번호의 다른 값은 끝에서만 나온다.
 * 칸마다 오려 내고 바탕을 다 칠하는데, 앞 칸의 그림은 그대로 보이므로 그 이름도 함께 견줘야 한다.
 * 요소에는 덱에 없는 자리를 적었다. 하나는 이름 없이 자리만 적은 것이다
 */
const MISNAMED_DRAW = `		drawObject(context, { name: ' ' }, box(0, 0, canvas.width, canvas.height));
		for (const [i, value] of props.values.entries()) {
			context.save();
			context.beginPath();
			context.rect(100 + 300 * i, 180, 200, 400);
			context.clip();
			context.fillStyle = '#f1faee';
			context.fillRect(0, 0, canvas.width, canvas.height);
			context.fillStyle = '#a8dadc';
			drawObject(context, { name: '창문' }, box(120 + 300 * i, 200, 160, 160));
			const [id, amount] = progress < 1 ? [i + 1, value] : [1, value + i];
			drawObject(context, { name: '막대', id, data: { 값: amount } }, box(120 + 300 * i, 400, 160, 160));
			context.restore();
		}`;
const MISNAMED_HTML = `<h1 data-object-from="/titel" style="position:absolute;top:40px;left:80px;margin:0;font-size:48px">{props.title}</h1>
<p data-object="칩" data-object-id="4" data-object-from="/values/3" style="position:absolute;top:600px;left:120px;margin:0;font-size:24px">{props.values.length}</p>`;

const allowedVar = (): string => {
	const name = THEME_CONTRACT.find((n) => n.startsWith('--color-'));
	if (name === undefined) throw new Error('테마 계약에 색 변수가 없다');
	return name;
};

/** 가장자리 글 치수와 진행도별 실패 수는 기본 글꼴로 고정해 왔다. 두 내용 테마는 아래 별도 시험에서 그린다. */
async function defaultFixture(): Promise<FixtureContent> {
	const content = await copyFixtureContent();
	cleanups.push(content.cleanup);
	await rename(join(content.root, 'themes'), join(content.root, 'unused-themes'));
	return content;
}

/**
 * 좋은 내용. 시험용 내용의 복사본에 두 가지를 더한다: 스킬대로 장면 폴더의 작은 자산(SVG·PNG·글꼴)을 import 하는 줄, 그리고
 * 계약 밖 변수를 쓰던 장면(bad-css-var)을 허용한 테마 변수로 고친 장면(css-var)
 */
const good = once(async () => {
	const content = await defaultFixture();
	const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>\n';
	await writeFile(join(content.root, 'scenes/sample-card/icon.svg'), svg);
	await cp(join(HUB, 'tests/fixtures/media/dot.png'), join(content.root, 'scenes/raw-canvas/badge.png'));
	// 글꼴은 타입 검사만 본다. 빌드는 import 한 파일을 산출물로 옮길 뿐이라 내용은 아무 바이트여도 된다
	await writeFile(join(content.root, 'scenes/raw-canvas/face.woff2'), 'wOF2');
	await editScene(content.root, 'sample-card/Scene.svelte', (text) =>
		text
			.replace('\tlet { props', "\timport icon from './icon.svg';\n\n\tlet { props")
			.replace('<h2>{title}</h2>', '<h2>{title}</h2>\n\t<img src={icon} alt="" />')
	);
	await editScene(content.root, 'raw-canvas/mount.ts', (text) =>
		text
			.replace(
				'type Props =',
				"import badge from './badge.png';\nimport face from './face.woff2';\n\nconst BADGE: string = badge;\nconst FACE: string = face;\n\ntype Props ="
			)
			.replace('target.append(canvas);', 'target.append(canvas);\n\timage.dataset.badge = BADGE;\n\timage.dataset.face = FACE;')
	);
	await cp(join(HUB, 'tests/fixtures/bad-scenes/bad-css-var'), join(content.root, 'scenes/css-var'), { recursive: true });
	await editScene(content.root, 'css-var/scene.ts', (text) => text.replace("id: 'bad-css-var'", "id: 'css-var'"));
	await editScene(content.root, 'css-var/Scene.svelte', (text) => text.replace('var(--brand-red)', `var(${allowedVar()})`));
	// 넘침은 무대가 내준 상자를 기준으로 잰다. 장면의 맨 위 요소가 캔버스 크기일 필요는 없고 HTML 요소일 필요도 없다
	await writeScene(content.root, 'small-title', SMALL_TITLE);
	await writeScene(content.root, 'svg-board', SVG_BOARD);
	// 보이지 않는 요소(visibility: hidden)는 자리도 글도 재지 않는다. 캔버스 밖으로 나가던 형제 주석을 숨긴 장면도 통과한다
	await writeScene(content.root, 'hidden-measure', HIDDEN_MEASURE);
	await cp(join(HUB, 'tests/fixtures/bad-scenes/sibling-note'), join(content.root, 'scenes/hidden-note'), { recursive: true });
	await editScene(content.root, 'hidden-note/scene.ts', (text) => text.replace("id: 'sibling-note'", "id: 'hidden-note'"));
	await editScene(content.root, 'hidden-note/Scene.svelte', (text) =>
		text.replace('.note {\n\t\tposition: absolute;', '.note {\n\t\tposition: absolute;\n\t\tvisibility: hidden;')
	);
	// 글 속 인라인 조각은 글자 상자가 줄 상자보다 조금 위로 나가도 걸리지 않는다
	await writeScene(content.root, 'edge-label', edgeTitle(0, NAVY_WORDS));
	await writeScene(content.root, 'edge-normal', edgeTitle(0, '기온 변화와 에너지 수요'));
	await writeScene(content.root, 'edge-box', edgeTitle(20, NAVY_WORDS));
	// 가장 바깥 상자가 캔버스를 덮으며 자르는 장면에서 보이지 않는 글, 따로 둔 창 안의 글, 글이 아닌 것은 가장자리에 걸쳐도 된다
	await writeScene(content.root, 'edge-bleed', EDGE_BLEED);
	// 세로로 잘라 내는 상자도 글이 다 보이면 통과한다
	await writeScene(content.root, 'clip-titles', CLIP_TITLES);
	await writeScene(content.root, 'clip-cards', CLIP_CARDS);
	await writeScene(content.root, 'zoom-cards', ZOOM_CARDS);
	await writeImageScenes(content.root);
	await writeClipScene(content.root, true);
	await writeNamedScene(content.root, 'named-marks', NAMED_DRAW, NAMED_HTML);
	await linkContent(content.root);
	return content.root;
});
const goodScenes = once(async () => checkScenes(await good()));
const goodCheck = once(async () => hubCheck(await good()));

type Kept = { file: string; width: number; height: number; reference: boolean };

/** 출력이 가리키는 화면 파일을 바로 읽어 둔다. 다음 실행이 그 폴더를 비우기 때문이다 */
async function keepImages(output: string): Promise<Kept[]> {
	const kept: Kept[] = [];
	for (const [, file] of output.matchAll(/ 화면: (\S+\.png)$/gm)) {
		if (file === undefined) continue;
		const png = PNG.sync.read(await readFile(file));
		const reference = (await stat(file.replace(/\.png$/, '-reference.png')).catch(() => null))?.isFile() === true;
		kept.push({ file, width: png.width, height: png.height, reference });
	}
	return kept;
}

/**
 * 그려 보면 걸리는 내용. 시험용 내용의 복사본에 위반 장면(rewind-break, overflow, path-break, missing-media, return-middle,
 * revisit-end, sibling-note, revealed-note, wide-label, nested-title, trim-title, padding-title, flat-title, short-title,
 * turned-title, missing-background)과 글이 잘리는 상자를 모은 장면(cut-cards), 캔버스 위로 잘리는 인라인 조각을 모은 장면
 * (edge-runs), 캔버스를 덮으며 자르는 상자 안에서 캔버스 가장자리에 잘리는 글을 모은 장면(edge-cuts), 키워서 글이 잘리는 상자를 모은
 * 장면(zoom-cuts), 색인이 잘린 영상을 둔 장면(tail-clip), 물체의 이름이 틀린 장면(wrong-names)을 넣고,
 * media-card·srcset-card·lazy-card 가 가리키는 그림의 바이트를 그림이 아닌 것으로 바꾸고, lerp-card 와 css-motion 의 미리보기를 틀린 값으로
 * 바꾼다. 타입 오류는 두지 않는다(그려 보는 실패만으로 끝 판정이 실패하는지 본다)
 */
const bad = once(async () => {
	const content = await defaultFixture();
	for (const scene of [
		'rewind-break',
		'overflow',
		'path-break',
		'missing-media',
		'return-middle',
		'revisit-end',
		'sibling-note',
		'revealed-note',
		'wide-label',
		'nested-title',
		'trim-title',
		'padding-title',
		'flat-title',
		'short-title',
		'turned-title',
		'missing-background'
	]) {
		await addFixtureScene(content.root, `bad-scenes/${scene}`);
	}
	await writeScene(content.root, 'cut-cards', CUT_CARDS);
	await writeScene(content.root, 'edge-runs', EDGE_RUNS);
	await writeScene(content.root, 'edge-cuts', EDGE_CUTS);
	await writeScene(content.root, 'zoom-cuts', ZOOM_CUTS);
	// 머리는 PNG 인데 그 뒤가 그림이 아닌 바이트. 형식은 머리에서 읽으므로 매체로 나가지만 브라우저는 그리지 못한다
	// (머리부터 받는 형식이 아닌 바이트는 없는 매체다. 그 갈래는 missing-media 가 본다)
	const brokenPng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('그림이 아니다\n')]);
	await writeFile(join(content.root, 'media/objects', PROBE_HEX.slice(0, 2), PROBE_HEX), brokenPng);
	await writeImageScenes(content.root);
	await writeClipScene(content.root, false);
	await writeNamedScene(content.root, 'wrong-names', MISNAMED_DRAW, MISNAMED_HTML);
	// 장면의 칸 선언과 맞지 않는 미리보기(글 칸에 수, 선언에 없는 열쇠)와 값이 null 인 미리보기
	await writeFile(join(content.root, 'scenes/lerp-card/preview.json'), '{ "title": 3, "subtitle": "둘째 줄" }\n');
	await writeFile(join(content.root, 'scenes/css-motion/preview.json'), 'null\n');
	await linkContent(content.root);
	return content.root;
});

/**
 * 타입만 틀린 내용. 시험용 내용의 복사본에서 미리보기를 모두 지우고(그려 볼 장면이 없어 브라우저를 띄우지 않는다) sample-card 에
 * 타입 오류를 심는다(빌드는 타입을 보지 않는다)
 */
const typeBroken = once(async () => {
	const content = await copyFixtureContent();
	cleanups.push(content.cleanup);
	for (const scene of await readdir(join(content.root, 'scenes'))) {
		await rm(join(content.root, 'scenes', scene, 'preview.json'), { force: true });
	}
	await editScene(content.root, 'sample-card/Scene.svelte', (text) =>
		text.replace('const title = ', "const wrong: number = 'x';\n\tconst title = ")
	);
	await linkContent(content.root);
	return content.root;
});
const badScenes = once(async () => {
	const ran = await checkScenes(await bad());
	return { ...ran, images: await keepImages(ran.output) };
});
const badCheck = once(async () => hubCheck(await bad()));

/**
 * 빌드가 거절하는 내용. 시험용 내용의 복사본에 계약 밖 테마 변수를 쓰는 장면(bad-css-var)을 넣고, lerp-card 에 금지한 API 를 심는다
 */
const rejected = once(async () => {
	const content = await copyFixtureContent();
	cleanups.push(content.cleanup);
	await addFixtureScene(content.root, 'bad-scenes/bad-css-var');
	await editScene(content.root, 'lerp-card/Scene.svelte', (text) =>
		text.replace('const title = ', 'const jitter = Math.random();\n\tconst title = ')
	);
	await linkContent(content.root);
	return content.root;
});
const rejectedScenes = once(async () => checkScenes(await rejected()));
const rejectedCheck = once(async () => hubCheck(await rejected()));

type Failure = { rule: string; scene: string; canvas: string | null; message: string };

/** 출력의 찾은 것 줄([규칙] 장면(캔버스): 글)을 읽는다 */
const failuresOf = (output: string): Failure[] =>
	[...output.matchAll(/^\[([a-z-]+)\] ([a-z0-9-]+)(?:\((\d+x\d+)\))?: (.*)$/gm)].map(([, rule = '', scene = '', canvas, message = '']) => ({
		rule,
		scene,
		canvas: canvas ?? null,
		message
	}));

const of = (failures: readonly Failure[], scene: string): Failure[] => failures.filter((failure) => failure.scene === scene);

/** 통과 줄에 적힌 그려 본 장면 */
const drawnOf = (output: string): string[] => /그려 본 장면 \d+개: ([a-z0-9, -]+)/.exec(output)?.[1]?.split(', ') ?? [];

/** 통과 줄에 적힌, 미리보기가 없어 그려 보지 않은 장면 */
const skippedOf = (output: string): string[] => /그려 보지 않은 장면 \d+개: ([a-z0-9, -]+)/.exec(output)?.[1]?.split(', ') ?? [];

const CANVASES = ['1280x720', '1280x800'];

test.describe('pnpm check:scenes', () => {
	test('내용 테마에서만 넘치는 장면을 두 명령 모두 테마와 캔버스별로 알린다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		await rename(join(content.root, 'scenes'), join(content.root, 'unused-scenes'));
		await writeScene(content.root, 'theme-width', '<div class="theme-width" style="height:20px"></div>\n');
		// 기본 테마에서는 판 안에 든다. 각 내용 테마만 1px씩 넘게 한다.
		const themes = ['plain', 'with-font'];
		for (const id of themes) {
			const file = join(content.root, 'themes', id, 'theme.css');
			await appendFile(file, `\n.ph-theme[data-theme="${id}"] .theme-width { width: 1281px; }\n`);
		}
		await linkContent(content.root);
		for (const run of [checkScenes, hubCheck]) {
			const ran = await run(content.root);
			const found = of(failuresOf(ran.output), 'theme-width');
			expect(found, ran.output).toHaveLength(themes.length * CANVASES.length * 3);
			expect(ran.code).toBe(1);
			for (const theme of themes) {
				for (const canvas of CANVASES) {
					const failures = found.filter((f) => f.canvas === canvas && f.message.includes(`테마 ${theme}:`));
					expect(failures.map((f) => f.rule)).toEqual(['canvas-overflow', 'canvas-overflow', 'canvas-overflow']);
					for (const failure of failures) expect(failure.message).toContain(`/${theme}-theme-width-${canvas}-canvas-overflow-`);
				}
			}
		}
	});

	test('기본 장면 열둘과 시험용 내용의 좋은 장면이 통과한다', async () => {
		// 허브가 가진 장면은 허브의 예제 내용과 함께 본다(인자 없이). 그 장면들의 미리보기가 예제 내용의 매체를 가리킨다
		const hub = await checkScenes();
		expect(hub.code, hub.output).toBe(0);
		expect(drawnOf(hub.output)).toEqual(expect.arrayContaining(HUB_SCENES));
		expect(hub.output).toContain('check:scenes: 통과');
		// 다른 내용 폴더에서는 그 폴더의 장면만 그린다
		const ran = await goodScenes();
		expect(ran.code, ran.output).toBe(0);
		expect(drawnOf(ran.output)).toEqual(GOOD_SCENES);
		expect(failuresOf(ran.output)).toEqual([]);
		expect(ran.output).toContain('check:scenes: 통과');
	});

	test('200px 글자를 쓴 장면은 다시 그린 화면이 같아 통과한다', async () => {
		// GPU 가 있는 macOS 에서 촬영용 Chrome 이 문서의 래스터나 2D 캔버스를 GPU 로 그리면 rewind-mismatch·path-mismatch 로 걸린다
		const content = await defaultFixture();
		await rename(join(content.root, 'scenes'), join(content.root, 'unused-scenes'));
		await writeScene(content.root, 'large-canvas', LARGE_CANVAS);
		await writeScene(content.root, 'large-title', LARGE_TITLE);
		await linkContent(content.root);
		const ran = await checkScenes(content.root);
		expect(ran.code, ran.output).toBe(0);
		expect(drawnOf(ran.output)).toEqual(['large-canvas', 'large-title']);
	});

	test('미리보기의 그림이 실제로 받아진다(media-card 의 naturalWidth > 0)', async () => {
		// media-card 의 미리보기는 시험용 매체의 그림을 가리킨다. 그림을 받아 그렸을 때만 통과한다
		const ran = await goodScenes();
		expect(ran.code, ran.output).toBe(0);
		expect(drawnOf(ran.output)).toContain('media-card');
		// 같은 주소가 그림이 아닌 바이트를 주면(받았지만 폭이 0) 통과하지 못한다. 깨진 그림인 채 찍은 화면을 통과로 두지 않는다
		const broken = await badScenes();
		const found = of(failuresOf(broken.output), 'media-card');
		expect(found.map((failure) => [failure.rule, failure.canvas])).toEqual(CANVASES.map((canvas) => ['render-failed', canvas]));
		for (const failure of found) expect(failure.message).toContain(`그리지 못하는 그림이 있다: /media/${PROBE_HEX}`);
	});

	test('없는 매체를 가리키는 미리보기는 preview-media-missing 으로 실패한다', async () => {
		const ran = await badScenes();
		expect(ran.code, ran.output).toBe(1);
		// 그리기 전에 한 번 걸린다. 캔버스마다 그려서 받지 못한 파일로 걸리는 것이 아니다
		const found = of(failuresOf(ran.output), 'missing-media');
		expect(found.map((failure) => [failure.rule, failure.canvas])).toEqual([['preview-media-missing', null]]);
		expect(found[0]?.message).toContain(MISSING_REF);
	});

	test('장면의 칸 선언과 맞지 않는 미리보기와 값이 null 인 미리보기는 그리지 않고 render-failed 로 실패한다', async () => {
		const ran = await badScenes();
		expect(ran.code, ran.output).toBe(1);
		const failures = failuresOf(ran.output);
		// 덱이 줄 수 없는 값으로 그린 화면을 통과로 두지 않는다. 맞지 않는 자리마다 한 줄이고 캔버스와 무관하다
		const wrong = of(failures, 'lerp-card');
		expect(wrong.map((failure) => [failure.rule, failure.canvas])).toEqual([
			['render-failed', null],
			['render-failed', null]
		]);
		expect(wrong[0]?.message).toContain('title');
		expect(wrong[1]?.message).toContain('subtitle');
		// preview.json 을 둔 장면은 미리보기가 없는 장면처럼 건너뛰지 않는다
		const empty = of(failures, 'css-motion');
		expect(empty.map((failure) => [failure.rule, failure.canvas])).toEqual([['render-failed', null]]);
		expect(empty[0]?.message).toContain('null');
	});

	test('미리보기가 없는 장면(probe-media, raw-canvas)은 skipped 에 실리고 실패하지 않는다', async () => {
		const ran = await goodScenes();
		expect(ran.code, ran.output).toBe(0);
		expect(skippedOf(ran.output)).toEqual(expect.arrayContaining(['probe-media', 'raw-canvas']));
		expect(drawnOf(ran.output)).not.toEqual(expect.arrayContaining(['probe-media']));
		expect(drawnOf(ran.output)).not.toEqual(expect.arrayContaining(['raw-canvas']));
		expect(failuresOf(ran.output)).toEqual([]);
	});

	test('등록되지 않은 테마 변수를 쓴 장면(bad-css-var)은 허브의 세대 빌드, .hub/check, check:scenes 가 모두 scene-css-var 로 거절하고, 허용한 변수만 쓴 장면은 셋 다 통과한다', async () => {
		const build = async (root: string) => {
			const cache = await tempDir('ph-check-scenes-cache-');
			try {
				return await buildGeneration({ hubRoot: HUB, contentRoot: root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
			} finally {
				await cache.cleanup();
			}
		};
		const refused = await build(await rejected());
		expect(refused.ok).toBe(false);
		expect(refused.ok ? [] : refused.errors.map((e) => [e.rule, e.scene])).toContainEqual(['scene-css-var', 'bad-css-var']);
		for (const ran of [await rejectedCheck(), await rejectedScenes()]) {
			expect(ran.code, ran.output).toBe(1);
			expect(ran.output).toMatch(/^\[scene-css-var\] bad-css-var: /m);
			// 빌드가 거절한 세대는 그려 보지 않는다
			expect(ran.output).toContain('그려 보는 검사: 빌드가 실패해 그려 보지 않았다');
		}

		// 같은 장면의 변수를 테마 계약의 이름으로 고치면 셋 다 통과한다
		expect(await readFile(join(await good(), 'scenes/css-var/Scene.svelte'), 'utf8')).toContain(`var(${allowedVar()})`);
		const built = await build(await good());
		expect(built.ok, JSON.stringify(built.ok ? null : built.errors, null, 2)).toBe(true);
		expect(built.ok ? Object.keys(built.manifest.scenes) : []).toContain('css-var');
		for (const ran of [await goodCheck(), await goodScenes()]) {
			expect(ran.code, ran.output).toBe(0);
			expect(ran.output).not.toContain('scene-css-var');
		}
	});

	test('rewind-break 는 rewind-mismatch, overflow 는 canvas-overflow 로 실패하고 PNG 를 남긴다', async () => {
		const ran = await badScenes();
		expect(ran.code, ran.output).toBe(1);
		const failures = failuresOf(ran.output);

		// 되감기를 깨는 장면은 두 캔버스에서 그 규칙으로만 걸린다. 되감은 진행도 0.5 와 0 이 처음 닿았을 때와 다르다
		const rewind = of(failures, 'rewind-break');
		expect([...new Set(rewind.map((failure) => failure.rule))]).toEqual(['rewind-mismatch']);
		expect([...new Set(rewind.map((failure) => failure.canvas))]).toEqual(CANVASES);
		expect(rewind.some((failure) => failure.message.startsWith('진행도 0.5:'))).toBe(true);
		expect(rewind.some((failure) => failure.message.startsWith('진행도 0:'))).toBe(true);

		// 캔버스를 넘는 장면은 넘는 진행도(0.5, 1)에서만 걸린다. 진행도 0 의 화면은 상자가 캔버스 안이고 글이 한 줄이다
		const overflow = of(failures, 'overflow');
		expect(overflow.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => [
				['canvas-overflow', canvas, '진행도 0.5'],
				['canvas-overflow', canvas, '진행도 1']
			])
		);
		// 캔버스 밖으로 나간 상자와, 제 상자를 넘친 글을 요소 이름으로 짚는다
		for (const failure of overflow) {
			expect(failure.message).toContain('div.box 가 캔버스');
			expect(failure.message).toContain('p.label 의 글이 상자를 넘친다');
		}

		// 걸린 화면마다 PNG 가 남고, 크기는 그 캔버스다. 어긋난 화면에는 견준 기준 화면도 함께 남는다
		for (const scene of ['rewind-break', 'overflow']) {
			for (const canvas of CANVASES) {
				const images = ran.images.filter((image) => image.file.includes(`/reports/check-scenes/${scene}-${canvas}-`));
				expect(images.length, `${scene} ${canvas}`).toBeGreaterThan(0);
				for (const image of images) {
					expect(`${image.width}x${image.height}`, image.file).toBe(canvas);
					expect(image.reference, image.file).toBe(scene === 'rewind-break');
				}
			}
		}
	});

	test('정지 자리로 바로 간 화면과 다른 자리를 거쳐 온 화면이 다르면 path-mismatch', async () => {
		const ran = await badScenes();
		// 지나온 길이 남는 장면은 끝(진행도 1)의 화면만 길에 따라 다르다. 되감은 화면은 같아 rewind-mismatch 로는 걸리지 않는다
		const found = of(failuresOf(ran.output), 'path-break');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.map((canvas) => ['path-mismatch', canvas, '진행도 1'])
		);
	});

	test('끝으로 건너뛴 뒤 처음 돌아온 가운데가 다르면 path-mismatch, 같은 문서에서 끝을 다시 밟은 화면이 다르면 rewind-mismatch', async () => {
		const ran = await badScenes();
		const failures = failuresOf(ran.output);
		// 가운데를 본 적 없이 끝에서 돌아온 가운데 화면만 다르다. 처음과 끝의 화면은 길과 상관없다
		expect(of(failures, 'return-middle').map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.map((canvas) => ['path-mismatch', canvas, '진행도 0.5'])
		);
		for (const failure of of(failures, 'return-middle')) expect(failure.message).not.toContain('바로 건너뛴');
		// 끝을 처음 밟은 화면은 어느 길로 왔든 같고, 같은 문서에서 끝을 다시 밟은 화면만 다르다
		expect(of(failures, 'revisit-end').map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.map((canvas) => ['rewind-mismatch', canvas, '진행도 1'])
		);
	});

	test('넘침은 무대가 내준 상자 아래 모든 요소를 잰다: 캔버스 밖으로 나간 형제 요소는 canvas-overflow, 캔버스보다 작은 뿌리와 SVG 뿌리는 통과', async () => {
		const ran = await badScenes();
		const found = of(failuresOf(ran.output), 'sibling-note');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of found) {
			expect(failure.message).toContain('aside.note 가 캔버스');
			expect(failure.message).toContain('오른쪽 1440');
		}
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toEqual(expect.arrayContaining(['small-title', 'svg-board']));
		expect(of(failuresOf(good.output), 'small-title')).toEqual([]);
		expect(of(failuresOf(good.output), 'svg-board')).toEqual([]);
	});

	test('보이지 않는 요소(visibility: hidden)는 자리와 글을 재지 않는다: 숨긴 측정용 글과 숨긴 형제는 통과, 숨긴 상자 안에서 다시 보이게 한 자손은 canvas-overflow', async () => {
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toEqual(expect.arrayContaining(['hidden-measure', 'hidden-note']));
		expect(of(failuresOf(good.output), 'hidden-measure')).toEqual([]);
		expect(of(failuresOf(good.output), 'hidden-note')).toEqual([]);
		// 숨긴 상자는 재지 않고, 그 안에서 visibility: visible 로 되돌린 자손은 제 자리로 잰다
		const found = of(failuresOf((await badScenes()).output), 'revealed-note');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of found) {
			expect(failure.message).toContain('p.shown 가 캔버스');
			expect(failure.message).toContain('오른쪽 1440');
			expect(failure.message).not.toContain('div.probe');
		}
	});

	test('글 속 인라인 조각은 세로로 글자 상자의 가운데 띠만 캔버스에 들면 된다: 캔버스 위 끝에 붙인 제목의 색만 준 조각은 통과, 가로로 나간 이름표와 캔버스 위로 글자가 잘리는 조각은 canvas-overflow', async () => {
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		for (const scene of ['edge-label', 'edge-normal', 'edge-box']) {
			expect(drawnOf(good.output)).toContain(scene);
			expect(of(failuresOf(good.output), scene)).toEqual([]);
		}
		const failures = failuresOf((await badScenes()).output);
		const every = CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]));
		const found = of(failures, 'wide-label');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(every);
		for (const failure of found) expect(failure.message).toMatch(/span\.name 가 캔버스\(1280×\d+\) 밖으로 나간다\(왼쪽 1180, /);
		// 줄보다 훨씬 큰 글자의 조각(무대가 내준 상자에 바로 둔 것, 블록 안의 것)과 숨긴 상자 안에서 다시 보이게 한 캔버스 위의 조각
		const runs = of(failures, 'edge-runs');
		expect(runs.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(every);
		for (const failure of runs) {
			for (const name of ['bare', 'big', 'revived']) {
				expect(failure.message).toMatch(new RegExp(`span\\.${name} 가 캔버스\\(1280×\\d+\\) 밖으로 나간다\\(왼쪽 \\d+, 위 -\\d`));
			}
		}
	});

	test('가장 바깥 상자가 캔버스를 덮으며 자르는 장면에서도 캔버스 가장자리에 걸려 일부만 보이는 글은 canvas-overflow, 밖에서 기다리는 글과 투명한 글, 따로 둔 창 안의 글, 도형은 통과', async () => {
		const found = of(failuresOf((await badScenes()).output), 'edge-cuts');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of found) {
			for (const [name, place] of [
				['right', String.raw`왼쪽 1200, 위 [\d.]+, 오른쪽 1[3-9]\d\d`],
				['below', String.raw`왼쪽 80, 위 (?:6[67]|7[45])\d`],
				['faint', '왼쪽 -60, '],
				// 카드는 글을 제 안에서 보이고, 그 카드가 캔버스 밖으로 나가 글이 잘린다
				['card', String.raw`왼쪽 1100, 위 [\d.]+, 오른쪽 1[3-4]\d\d`],
				['label', '왼쪽 1240, '],
				['turned', String.raw`왼쪽 [\d.]+, 위 -\d`],
				['inner', '왼쪽 1200, '],
				['loose', '왼쪽 -60, ']
			]) {
				expect(failure.message).toMatch(new RegExp(String.raw`div\.${name} 의 글이 캔버스\(1280×(?:720|800)\) 가장자리에서 잘린다\(${place}`));
			}
		}
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toContain('edge-bleed');
		expect(of(failuresOf(good.output), 'edge-bleed')).toEqual([]);
	});

	test('인라인 태그 안의 글이 잘리거나 줄 하나도 다 들지 않는 상자에서 잘리는 글은 canvas-overflow', async () => {
		const ran = await badScenes();
		const failures = failuresOf(ran.output);
		const steps = ['진행도 0', '진행도 0.5', '진행도 1'];
		// 글이 <strong> 안에만 있어도, 그 글을 담은 블록(h1)의 상자로 본다
		const nested = of(failures, 'nested-title');
		expect(nested.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => steps.map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of nested) expect(failure.message).toMatch(/h1\.title 의 글이 상자를 넘친다\(글 \d+×\d+, 상자 120×/);
		// 72px 줄을 48px 상자에 넣고 잘라 낸다. 글자 크기만큼의 여유로 넘기지 않는다
		const trimmed = of(failures, 'trim-title');
		expect(trimmed.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => steps.map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of trimmed) expect(failure.message).toMatch(/div\.title 의 글이 상자를 넘친다\(글 \d+×72, 상자 \d+×48\)/);
	});

	test('세로로 잘라 내는 상자는 글자 크기 절반의 여유 없이 줄이 들어가는지 본다: 위 안여백 아래로 줄이 다 들지 않는 상자와 글자가 줄보다 큰 상자는 canvas-overflow, 줄이 다 드는 상자와 자르지 않는 제목은 통과', async () => {
		const failures = failuresOf((await badScenes()).output);
		const steps = ['진행도 0', '진행도 0.5', '진행도 1'];
		// 72px 줄을 위 안여백 24px 아래 48px 에 넣는다. 상자(clientHeight)는 72px 이지만 줄이 들 자리는 48px 이다
		const padded = of(failures, 'padding-title');
		expect(padded.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => steps.map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of padded) expect(failure.message).toMatch(/div\.title 의 글이 상자를 넘친다\(글 \d+×\d+, 상자 600×72\)/);
		// 48px 줄은 48px 상자에 들지만 80px 글자는 들지 않는다
		const flat = of(failures, 'flat-title');
		expect(flat.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => steps.map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of flat) expect(failure.message).toMatch(/div\.title 의 글이 상자를 넘친다\(글 \d+×\d+, 상자 \d+×48\)/);
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toContain('clip-titles');
		expect(of(failuresOf(good.output), 'clip-titles')).toEqual([]);
	});

	test('줄 높이를 정하지 않은(normal) 글을 잘라 내는 상자는 글꼴이 정한 줄이 드는지 상자 안의 세로로 본다: 줄보다 낮은 상자는 돌려도 canvas-overflow, 높이를 글에 맡긴 큰 글자의 두 줄과 돌린 이름표는 통과', async () => {
		// 48px 글자 한 줄을 50px 상자에 넣는다. 글자 크기(48)는 들지만 글꼴이 정한 줄(약 58)은 들지 않는다
		const found = of(failuresOf((await badScenes()).output), 'short-title');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of found) expect(failure.message).toMatch(/div\.title 의 글이 상자를 넘친다\(글 \d+×\d+, 상자 \d+×50\)/);
		// 상자를 90° 돌려도 상자 안의 세로로 본다. 48px 글자 한 줄을 32px 상자에 넣은 돌린 제목은 걸린다
		const turned = of(failuresOf((await badScenes()).output), 'turned-title');
		expect(turned.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of turned) expect(failure.message).toMatch(/div\.title 의 글이 상자를 넘친다\(글 \d+×\d+, 상자 480×32\)/);
		// clip-titles 의 p.auto(글자 100px, 두 줄, 높이는 글에 맡김)와 높이를 글에 맡기고 돌린 p.turned 는 통과한다
		const good = await goodScenes();
		expect(of(failuresOf(good.output), 'clip-titles')).toEqual([]);
	});

	test('세로로 잘라 내는 상자는 글이 실제로 놓인 자리로 본다: 앞 블록이나 큰 조각이 민 글, overflow: clip 의 안여백 밖으로 나간 글, 돌리거나 줄인 두 줄은 canvas-overflow, 큰 수 옆의 작은 단위와 장식만 가장자리를 넘는 카드, 기울인 수 카드는 통과', async () => {
		const found = of(failuresOf((await badScenes()).output), 'cut-cards');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of found) {
			// 88px 블록 아래의 40px 줄은 100px 카드에 12px 만 든다
			expect(failure.message).toContain('div.pushed 의 글이 상자를 넘친다(글 400×128, 상자 400×100)');
			// 조각의 줄(120px)과 글자(96px)가 40px 상자보다 크다
			expect(failure.message).toMatch(/div\.tall-run 의 글이 상자를 넘친다\(글 400×\d+, 상자 400×40\)/);
			expect(failure.message).toMatch(/div\.big-run 의 글이 상자를 넘친다\(글 400×\d+, 상자 400×40\)/);
			// overflow: clip 도 안여백 상자(12 + 24)에서 자른다
			expect(failure.message).toMatch(/div\.short 의 글이 상자를 넘친다\(글 400×\d+, 상자 400×36\)/);
			// 돌리거나 줄인 상자는 상자 안의 치수로 본다. 48px 줄 둘은 48px 상자에 들지 않는다
			expect(failure.message).toContain('div.two.turned 의 글이 상자를 넘친다(글 400×96, 상자 400×48)');
			expect(failure.message).toContain('div.two.shrunk 의 글이 상자를 넘친다(글 400×96, 상자 400×48)');
		}
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toContain('clip-cards');
		expect(of(failuresOf(good.output), 'clip-cards')).toEqual([]);
	});

	test('확대·축소(zoom)한 글은 화면에 놓인 크기로 본다: 키워서 잘리는 상자와 키운 조각은 canvas-overflow, 줄인 카드는 통과', async () => {
		const found = of(failuresOf((await badScenes()).output), 'zoom-cuts');
		expect(found.map((failure) => [failure.rule, failure.canvas, failure.message.split(':')[0]])).toEqual(
			CANVASES.flatMap((canvas) => ['진행도 0', '진행도 0.5', '진행도 1'].map((at) => ['canvas-overflow', canvas, at]))
		);
		for (const failure of found) {
			// 상자의 치수는 키우기 전의 것으로 적힌다. 키운 글자(128px)는 키운 상자(100px)에 들지 않는다
			expect(failure.message).toMatch(/div\.crop 의 글이 상자를 넘친다\(글 400×\d+, 상자 400×50\)/);
			expect(failure.message).toMatch(/div\.ancestor 의 글이 상자를 넘친다\(글 400×\d+, 상자 400×50\)/);
			expect(failure.message).toMatch(/div\.span 의 글이 상자를 넘친다\(글 \d+×\d+, 상자 400×100\)/);
			// 돌리거나 늘인 상자의 줄 수는 변형하기 전의 자리로 센다. 화면에 놓인 자리로 세면 변형이 좁힌 두 줄을 한 줄로 센다
			expect(failure.message).toMatch(/div\.turned 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			expect(failure.message).toMatch(/div\.shrunk 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			expect(failure.message).toMatch(/div\.scaled 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			// 상자를 만들지 않는 조상과 글 속 인라인 조상에 적은 변형은 걸리지 않는다. 그 값까지 거꾸로 걸면 두 줄을 한 줄로 센다
			expect(failure.message).toMatch(/div\.boxless 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			expect(failure.message).toMatch(/div\.inlined 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			expect(failure.message).toMatch(/div\.listed 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			expect(failure.message).toMatch(/div\.rubied 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			expect(failure.message).toMatch(/div\.glossed 의 글이 상자를 넘친다\(글 400×96, 상자 400×78\)/);
			// 돌린 상자의 한 줄은 줄 수와 상자 안의 치수로는 잘림이 보이지 않는다. 글 조각을 변형하기 전의 자리로 되돌려, 글자
			// 크기만큼의 띠가 잘라 내는 위아래 가장자리를 넘는지로 잡는다
			expect(failure.message).toMatch(/div\.bignum 의 글이 상자를 넘친다\(글 400×\d+, 상자 400×48\)/);
			expect(failure.message).toMatch(/div\.sunk 의 글이 상자를 넘친다\(글 400×\d+, 상자 400×48\)/);
			expect(failure.message).toMatch(/div\.topped 의 글이 상자를 넘친다\(글 300×100, 상자 300×100\)/);
		}
		// 돌린 한 줄의 조각은 줄 방향으로 갈수록 화면에서 위아래로 어긋난다. 그 어긋남을 줄로 세면 한 줄(64px)이 둘(128px)이 되어
		// 위 안여백 아래의 84px 에서 걸린다. 큰 수를 둔 한 줄도 68px 에 담으면 통과한다. 돌린 상자의 띠는 글자 크기뿐이라, 줄의 빈
		// 자리만 가장자리를 넘는 글(줄 80px 의 40px 글자를 8px 올림)도 통과한다
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toContain('zoom-cards');
		expect(of(failuresOf(good.output), 'zoom-cards')).toEqual([]);
	});

	test('srcset 으로만 둔 그림도 받아지기를 기다리고, 받은 바이트가 그림이 아니면 render-failed', async () => {
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toContain('srcset-card');
		expect(of(failuresOf(good.output), 'srcset-card')).toEqual([]);
		const broken = await badScenes();
		const found = of(failuresOf(broken.output), 'srcset-card');
		expect(found.map((failure) => [failure.rule, failure.canvas])).toEqual(CANVASES.map((canvas) => ['render-failed', canvas]));
		for (const failure of found) expect(failure.message).toContain(`그리지 못하는 그림이 있다: /media/${PROBE_HEX}`);
	});

	test('화면에 닿을 때 받는 그림(loading="lazy")도 받기를 마쳤으면 같은 기준으로 본다: 그림이면 통과, 그림이 아니면 render-failed', async () => {
		// lazy-card 는 그 그림이 받기를 마칠 때까지 준비로 기다린다. 그래서 검사가 볼 때 그림은 늘 받기를 마친 상태다
		const good = await goodScenes();
		expect(drawnOf(good.output)).toContain('lazy-card');
		expect(of(failuresOf(good.output), 'lazy-card')).toEqual([]);
		const found = of(failuresOf((await badScenes()).output), 'lazy-card');
		expect(found.map((failure) => [failure.rule, failure.canvas])).toEqual(CANVASES.map((canvas) => ['render-failed', canvas]));
		for (const failure of found) expect(failure.message).toContain(`그리지 못하는 그림이 있다: /media/${PROBE_HEX}`);
	});

	test('그린 문서가 받지 못한 파일(404)이 있으면 그 경로를 적고 render-failed', async () => {
		// CSS 배경으로 부른 매체는 미리보기의 매체 확인이 보지 못한다. 그린 문서의 요청을 들어 잡는다
		const ran = await badScenes();
		const found = of(failuresOf(ran.output), 'missing-background');
		expect(found.map((failure) => [failure.rule, failure.canvas])).toEqual(CANVASES.map((canvas) => ['render-failed', canvas]));
		for (const failure of found) expect(failure.message).toContain(`받지 못한 파일(404): /media/${'f'.repeat(64)}`);
	});

	test('색인이 파일 끝에 있는 영상은 Chrome 이 첫 요청을 스스로 끊어도 통과하고, 색인이 잘려 읽지 못하는 영상은 render-failed', async () => {
		const good = await goodScenes();
		expect(of(failuresOf(good.output), 'tail-clip'), good.output).toEqual([]);
		expect(drawnOf(good.output)).toContain('tail-clip');
		// 끊긴 요청을 세지 않아도 읽지 못한 영상은 영상의 오류로 걸린다
		const found = of(failuresOf((await badScenes()).output), 'tail-clip');
		expect(found.map((failure) => [failure.rule, failure.canvas])).toEqual(CANVASES.map((canvas) => ['render-failed', canvas]));
	});

	test('물체에 붙인 이름은 기본 테마의 1280x720 에서만 보고, 틀린 것마다 처음 나온 진행도에서 한 번 object-name 으로 알린다', async () => {
		const found = of(failuresOf((await badScenes()).output), 'wrong-names');
		expect(found).toEqual([
			{
				rule: 'object-name', scene: 'wrong-names', canvas: '1280x720',
				message: [
					'진행도 0: 이름이 빈 물체가 있다. 이름을 적거나 이름표를 뗀다',
					'물체 「창문」: 같은 이름이 여럿인데 번호가 없는 것이 있다. 물체마다 다른 번호를 붙인다',
					'이름 없는 물체: 적은 자리 /titel 에 덱의 값이 없다',
					'물체 「칩」 4번: 적은 자리 /values/3 에 덱의 값이 없다'
				].join('; ')
			},
			{
				rule: 'object-name', scene: 'wrong-names', canvas: '1280x720',
				message: '진행도 1: 물체 「막대」 1번: 같은 번호에 다른 값을 적었다(값 30, 51). 다른 물체면 번호를 달리 붙인다'
			}
		]);
		// 한 차례에 두 번 그린 그림, 나눠 그린 물체, 화면마다 달라지는 값, 보이지 않는 이름표는 걸리지 않는다
		const good = await goodScenes();
		expect(good.code, good.output).toBe(0);
		expect(drawnOf(good.output)).toContain('named-marks');
		expect(of(failuresOf(good.output), 'named-marks')).toEqual([]);
	});

	test('스킬 예제 장면이 check:scenes 를 통과한다', async () => {
		const skills = await skillsWithExamples();
		expect(skills.length).toBeGreaterThan(0);
		for (const skill of skills) {
			const content = await copySkillContent(skill);
			try {
				const ran = await checkScenes(content.root);
				expect(ran.code, `${skill}: ${ran.output}`).toBe(0);
				expect(content.scenes.length, skill).toBeGreaterThan(0);
				expect(drawnOf(ran.output), skill).toEqual(content.scenes.toSorted());
			} finally {
				await content.cleanup();
			}
		}
	});
});

test.describe('.hub/check', () => {
	const passed = (ran: Run): void => {
		expect(ran.code, ran.output).toBe(0);
		expect(ran.output).toContain('.hub/check: 통과');
	};

	test('내용 폴더에서 .hub/check 가 check:scenes 를 돌린다', async () => {
		// 그 폴더의 장면만 그린다. 허브가 가진 장면은 빌드만 한다
		const ran = await goodCheck();
		passed(ran);
		expect(ran.output).toMatch(/빌드 검사: 통과\(허브의 장면까지 \d+개\)/);
		expect(drawnOf(ran.output)).toEqual(GOOD_SCENES);
		expect(skippedOf(ran.output)).toEqual(expect.arrayContaining(['probe-media', 'raw-canvas']));
		// 그려서 걸리는 장면이 있으면 빌드가 통과해도 실패한다. 찾은 것은 check:scenes 와 같은 줄로 나온다
		const failed = await badCheck();
		expect(failed.code, failed.output).toBe(1);
		expect(failed.output).toMatch(/빌드 검사: 통과\(허브의 장면까지 \d+개\)/);
		expect(failed.output).toMatch(/그려 보는 검사: 실패\(찾은 것 \d+건\)/);
		// 이 복사본의 실패는 그려 보는 검사의 것뿐이다. 타입 검사는 통과해, 끝 판정이 그려 보는 실패를 따로 세는지를 본다
		expect(failed.output).toContain('타입 검사: 통과');
		expect(failed.output).toContain('.hub/check: 실패');
		const failures = failuresOf(failed.output);
		expect(of(failures, 'rewind-break').map((failure) => failure.rule)).toContain('rewind-mismatch');
		expect(of(failures, 'path-break').map((failure) => failure.rule)).toContain('path-mismatch');
		expect(of(failures, 'overflow').map((failure) => failure.rule)).toContain('canvas-overflow');
		expect(of(failures, 'missing-media').map((failure) => failure.rule)).toEqual(['preview-media-missing']);
	});

	test('content:link 를 한 시험용 내용에서 .hub/check 가 통과한다', async () => {
		// lerp-card 는 내용 폴더만의 패키지(d3-interpolate)와 scene-kit 을 함께 import 한다
		expect(await readFile(join(await good(), 'scenes/lerp-card/Scene.svelte'), 'utf8')).toContain("from 'd3-interpolate'");
		const ran = await goodCheck();
		passed(ran);
		expect(ran.output).toContain('타입 검사: 통과');
	});

	test('장면 파일이 아직 없는 새 내용 폴더에서도 .hub/check 가 네 결과를 내고 통과하고, 덱이 빠진 매체를 가리키면 실패한다', async () => {
		const tmp = await tempDir('ph-empty-');
		try {
			// 의존성 없는 package.json 과 잠금 파일, 스킬의 tsconfig.json, 비어 있는 scenes/ 만 있다
			const root = join(tmp.dir, 'content');
			await mkdir(join(root, 'scenes'), { recursive: true });
			await writeFile(join(root, 'scenes', '.gitkeep'), '');
			for (const name of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples/content', name), join(root, name));
			const [tsconfig] = await skillTsconfigs();
			expect(tsconfig).toBeDefined();
			await writeFile(join(root, 'tsconfig.json'), `${JSON.stringify(tsconfig, null, '\t')}\n`);
			await linkContent(root);

			const ran = await hubCheck(root);
			passed(ran);
			expect(ran.output).toMatch(/빌드 검사: 통과\(허브의 장면까지 \d+개\)/);
			// 그 폴더에 장면이 없으니 브라우저를 띄우지 않는다
			expect(ran.output).toContain('그려 보는 검사: 그려 볼 장면이 없다');
			expect(ran.output).toContain('매체 검사: 통과(덱 0개가 가리키는 매체 0개)');
			expect(ran.output).toContain('타입 검사: 검사할 장면 파일이 없다');

			// 이 기기에 없는 매체를 가리키는 덱. 다른 갈래가 모두 통과해도 검사는 실패한다
			const absent = 'e'.repeat(64);
			const segment = { id: 'cover', scene: 'two-column', sceneVersion: 1, seed: 1, props: { image: `media:${absent}` }, beats: [] };
			await putDeck(root, 'talk', deckJson({ id: 'talk', title: '발표', segments: [segment] }));
			const missing = await hubCheck(root);
			expect(missing.code, missing.output).toBe(1);
			expect(missing.output).toContain(`[media-missing] 덱 talk 구간 cover: media:${absent} 의 바이트가 이 기기에 없다.`);
			expect(missing.output).toContain('매체 검사: 실패(찾은 것 1건)');
			expect(missing.output).toMatch(/빌드 검사: 통과\(허브의 장면까지 \d+개\)/);
			expect(missing.output).toContain('.hub/check: 실패');
		} finally {
			await tmp.cleanup();
		}
	});

	test('바깥 복사본의 장면에만 타입 오류를 심으면 그 폴더에서 돌린 .hub/check 가 실패한다', async () => {
		// 빌드는 타입을 보지 않으므로 통과하고, 타입 검사가 그 파일을 짚는다. 그려 볼 장면이 없어 그려 보는 검사는 통과한다
		const ran = await hubCheck(await typeBroken());
		expect(ran.code, ran.output).toBe(1);
		expect(ran.output).toMatch(/빌드 검사: 통과\(허브의 장면까지 \d+개\)/);
		expect(ran.output).toMatch(/그려 보는 검사: 통과\(그려 본 장면 0개/);
		expect(ran.output).toContain('sample-card/Scene.svelte');
		expect(ran.output).toContain('타입 검사: 실패');
		expect(ran.output).not.toContain('forbidden-api');
	});

	test('스킬대로 장면 폴더의 작은 자산(SVG·PNG·글꼴)을 import 하면 .hub/check 의 빌드와 타입 검사가 함께 통과한다', async () => {
		const root = await good();
		expect(await readFile(join(root, 'scenes/sample-card/Scene.svelte'), 'utf8')).toContain("import icon from './icon.svg'");
		expect(await readFile(join(root, 'scenes/raw-canvas/mount.ts'), 'utf8')).toContain("import face from './face.woff2'");
		const ran = await goodCheck();
		passed(ran);
		expect(ran.output).toMatch(/빌드 검사: 통과\(허브의 장면까지 \d+개\)/);
		expect(ran.output).toContain('타입 검사: 통과');
		// 자산을 import 한 장면도 그려진다
		expect(drawnOf(ran.output)).toContain('sample-card');
	});

	test('바깥 복사본의 장면에만 금지 API 를 심으면 .hub/check 가 forbidden-api 로 실패한다', async () => {
		const ran = await rejectedCheck();
		expect(ran.code, ran.output).toBe(1);
		expect(ran.output).toMatch(/^\[forbidden-api\] lerp-card: /m);
	});
});
