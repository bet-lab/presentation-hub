import type { BrowserContext, Page } from '@playwright/test';
import {
	CanvasOverflow,
	Drawn,
	Jumped,
	RenderFailed,
	Returned,
	Revisited,
	Rewound,
	Shot,
	Walked,
	type Rendering,
	type Route
} from './check.model.ts';
import { Detail, Progress, type Canvas } from './check.values.ts';
import type { PngCodec } from './png.server.ts';

// 캡처 문서를 Chrome 으로 열어 찍는다. 플레이어의 캡처 창구(window.__deck)로 정지 자리를 옮기고, 자리마다 화면을 찍고 넘침을 잰다.
// Playwright 는 검사를 돌릴 때만 불러온다(openPainter 안의 import()). 서버가 불러오는 면에 들어가지 않는다.
//
// 찍는 길. 한 구간짜리 덱의 정지 자리 0·1·2 는 진행도 0·0.5·1 이다. 화면마다 닿은 길을 달고, 견줄 기준은 그 길이 정한다
// (compare.decide.ts 의 referenceOf).
// - 걷는 문서: 열어 선 0, 차례로 0.5, 1 을 찍는다(걸어서 처음 닿은 화면. 견줄 때의 기준이고 넘침도 여기서 잰다).
//   그 뒤 0.5 와 0 으로 되감아 다시 찍는다(Rewound).
// - 건너뛰는 문서: 새 문서를 열어 0.5 를 거치지 않고 바로 1 로 가서 찍고(Jumped), 거기서 바로 0 으로 되감아 찍고(Rewound),
//   다시 1 을 밟아 찍고(Revisited), 끝에서 처음으로 0.5 로 돌아와 찍는다(Returned). 이 문서는 0.5 를 그 전에 본 적이 없다.
// 견주는 두 화면은 모두 같은 방법으로 찍는다: 문서 전체를 다시 그리게 한 뒤 찍는다. Chrome 의 합성기는 바뀐 곳만 다시 그려, 같은
// 내용이라도 어떤 화면에서 왔는지에 따라 가장자리 화소가 달라질 수 있다. 다시 그리게 하면 화면이 지금의 DOM 과 스타일만으로 정해져,
// 같은 엔진 안에서 화소 하나까지 같은지를 물을 수 있다.

export type Painter = {
	/** 캡처 문서(url)를 그 캔버스 크기의 창에서 열어 모든 길을 찍는다. 그리지 못하면 그 까닭이다 */
	render(url: string, canvas: Canvas): Promise<Rendering>;
	close(): Promise<void>;
};

/**
 * 문서 안에서 돈다. at 이 있으면 그 정지 자리로 가고, 준비되기를 기다린 뒤 덱의 정지 자리 수를 돌려준다.
 * 캡처 창구가 거절하면 까닭의 이름과 글을 돌려준다(no-deck, deck-rejected, seek-out-of-range, seek-superseded, ready-timeout, ready-failed)
 */
const settleInPage = async (at: number | null): Promise<number | string> => {
	const isDeck = (raw: unknown): raw is { stops(): number; seek(to: number): Promise<void>; ready(): Promise<void> } =>
		typeof raw === 'object' && raw !== null && 'stops' in raw && 'seek' in raw && 'ready' in raw;
	const deck: unknown = Reflect.get(window, '__deck');
	if (!isDeck(deck)) return '플레이어 문서에 캡처 창구(window.__deck)가 없다';
	try {
		if (at !== null) await deck.seek(at);
		await deck.ready();
		return deck.stops();
	} catch (reason) {
		return reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
	}
};

/**
 * 문서 안에서 돈다. 출처를 가진 그림(<img>)이 아직 받는 중이면 null, 모두 끝났으면 받았지만 그리지 못하는 그림(폭이 0)의 출처다.
 * 기다림과 깨짐을 같은 기준으로 가린다. 출처는 고른 주소(currentSrc), src, srcset, <picture> 의 <source> 가운데 하나라도 있으면
 * 있는 것이다. 고르는 중이거나 받는 중이면(complete 가 아니다) 끝나기를 기다린다. 준비 신호로 그림을 기다리지 않는 장면도 그림이
 * 든 화면으로 찍히게 한다. 화면에 닿을 때 받는 그림(loading="lazy")은 기다리지 않는다. 그래도 받기를 마쳤으면(complete) 깨졌는지 본다
 */
const imagesInPage = (): string[] | null => {
	const sourced = (img: HTMLImageElement): boolean =>
		img.currentSrc !== '' ||
		(img.getAttribute('src') ?? '') !== '' ||
		(img.getAttribute('srcset') ?? '') !== '' ||
		(img.parentElement instanceof HTMLPictureElement && img.parentElement.querySelector('source[srcset]') !== null);
	const watched = [...document.images].filter(sourced);
	if (watched.some((img) => img.loading !== 'lazy' && !img.complete)) return null;
	const where = (img: HTMLImageElement): string => {
		const url = img.currentSrc === '' ? img.src : img.currentSrc;
		return url === '' ? `srcset ${img.getAttribute('srcset') ?? ''}` : new URL(url).pathname;
	};
	return watched.filter((img) => img.complete && img.naturalWidth === 0).map(where);
};

/** 그림을 기다리는 한도(ms). 캡처 창구의 준비 한도와 같다 */
const IMAGE_TIMEOUT = 15_000;

/** 문서 안에서 돈다. 문서 전체를 감췄다 되돌려 다시 그리게 한다. 프레임을 두 번씩 기다려 감춘 화면과 되돌린 화면이 모두 그려진 뒤 끝난다 */
const repaintInPage = async (): Promise<void> => {
	const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));
	document.body.style.setProperty('visibility', 'hidden');
	await frame();
	await frame();
	document.body.style.removeProperty('visibility');
	await frame();
	await frame();
};

/**
 * 문서 안에서 돈다. 보이는 구간의 장면이 넘치는 곳을 요소마다 한 줄로 돌려준다. 기준은 보이는 무대(.ph-stage)가 장면에 내준
 * 상자(.ph-theme)다. 그 아래 모든 요소(맨 위 요소 여럿과 그 자손, SVG 요소도)는 캔버스 밖으로 나가지 않으며, 글을 담은 블록은
 * 제 상자 밖으로 글이 넘치지 않는다. 일부러 잘라 보이는 창(overflow 가 visible 이 아닌 조상) 안의 요소는 자리를 재지 않고 글만
 * 본다. 보이지 않는 요소(visibility 가 hidden·collapse)는 재지 않고, 글 속 인라인 조각은 가로 자리만 잰다. 자리는 논리 캔버스 px 로 잰다.
 * 기준 상자가 없거나 캔버스 크기가 아니면 장면이 아니라 허브의 결함이라, 그 까닭을 글 하나로 돌려준다(그 캔버스의 render-failed)
 */
const overflowsInPage = ({ w, h }: { w: number; h: number }): string | string[] => {
	const shown = [...document.querySelectorAll('.ph-stage')].find((stage) => !stage.hasAttribute('inert'));
	const root = shown?.querySelector(':scope > .ph-theme');
	if (shown === undefined || root === null || root === undefined) return '보이는 무대에 장면을 담는 상자(.ph-stage > .ph-theme)가 없다';
	const box = shown.getBoundingClientRect();
	const scale = box.width / w;
	const round = (value: number): number => Math.round(value * 10) / 10;
	const at = (el: Element): { left: number; top: number; right: number; bottom: number } => {
		const r = el.getBoundingClientRect();
		return {
			left: round((r.left - box.left) / scale),
			top: round((r.top - box.top) / scale),
			right: round((r.right - box.left) / scale),
			bottom: round((r.bottom - box.top) / scale)
		};
	};
	const name = (el: Element): string => [el.tagName.toLowerCase(), ...[...el.classList].filter((c) => !c.startsWith('svelte-'))].join('.');
	const place = (r: { left: number; top: number; right: number; bottom: number }): string =>
		`왼쪽 ${r.left}, 위 ${r.top}, 오른쪽 ${r.right}, 아래 ${r.bottom}`;
	const whole = at(root);
	if ([whole.left, whole.top, whole.right - w, whole.bottom - h].some((d) => Math.abs(d) > 0.5)) {
		return `무대가 장면에 내준 상자(.ph-theme)가 캔버스(${w}×${h})와 다르다(${place(whole)})`;
	}
	const problems: string[] = [];
	// 보이지 않는 요소(계산된 visibility 가 hidden·collapse)는 자리도 글도 재지 않는다. 글 너비를 재려고 숨겨 둔 요소가 그렇다.
	// visibility 는 물려받는 값이라 요소마다 제 값을 본다: 숨긴 조상 안에서 visible 로 되돌린 자손은 잰다
	const unseen = (el: Element): boolean => ['hidden', 'collapse'].includes(getComputedStyle(el).visibility);
	// 조상 찾기는 기준 상자에서 멈춘다. 무대 자체가 잘라 보이는 것은 장면이 일부러 잘라 보이는 창이 아니다
	const cropped = (el: Element): boolean => {
		for (let p = el.parentElement; p !== null && p !== root; p = p.parentElement) {
			const style = getComputedStyle(p);
			if (style.overflowX !== 'visible' || style.overflowY !== 'visible') return true;
		}
		return false;
	};
	// 글 속 인라인 조각(옮기지 않은 인라인 HTML 요소. 그림·영상 같은 대체 요소는 아니다)은 가로 자리만 잰다. 그 상자의 높이는 글꼴의
	// 글자 상자라 줄 상자보다 위아래로 조금 나간다(캔버스 위 끝에 붙인 64px 제목의 <span> 이 위로 3px). 그 글의 세로 자리는 글을 담은
	// 블록의 상자가 본다. 옮긴 인라인(position 이 static 이 아님), inline-block·inline-flex, 대체 요소, SVG 요소는 두 축을 잰다
	const REPLACED = new Set(['IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'EMBED', 'OBJECT', 'INPUT', 'TEXTAREA', 'SELECT']);
	const inlineRun = (el: Element): boolean => {
		if (!(el instanceof HTMLElement) || REPLACED.has(el.tagName)) return false;
		const style = getComputedStyle(el);
		return style.display === 'inline' && style.position === 'static';
	};
	for (const el of root.querySelectorAll('*')) {
		if (unseen(el)) continue;
		const r = at(el);
		const sized = r.right - r.left > 0 && r.bottom - r.top > 0;
		const across = r.left < -0.5 || r.right > w + 0.5;
		const down = !inlineRun(el) && (r.top < -0.5 || r.bottom > h + 0.5);
		if (sized && !cropped(el) && (across || down)) {
			problems.push(`${name(el)} 가 캔버스(${w}×${h}) 밖으로 나간다(${place(r)})`);
		}
	}

	// 글 상자. 비지 않은 글 마디마다 그 글을 담는 블록(인라인이 아닌 가장 가까운 조상)이다. 글이 <strong>·<span> 같은 인라인
	// 자손 안에만 있어도 그 블록을 본다. 그보다 위의 조상은 보지 않는다(일부러 움직이는 판이 제 글을 넘는다고 걸리지 않게).
	// SVG 안의 글은 보지 않는다(그림의 일부다). 보이지 않는 글(그 글을 둔 요소가 보이지 않는다)도 보지 않는다
	const inline = (el: Element): boolean => ['inline', 'contents'].includes(getComputedStyle(el).display);
	const texts = new Map<HTMLElement, Text[]>();
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (!(node instanceof Text) || node.data.trim() === '' || node.parentElement === null) continue;
		if (node.parentElement.closest('svg') !== null || unseen(node.parentElement)) continue;
		let holder: Element | null = node.parentElement;
		while (holder !== null && holder !== root && inline(holder)) holder = holder.parentElement;
		if (holder instanceof HTMLElement && holder !== root) texts.set(holder, [...(texts.get(holder) ?? []), node]);
	}
	/** 글 마디들이 화면에 놓인 조각(줄마다 하나 이상). 자리는 화면 px 다 */
	const fragmentsOf = (nodes: readonly Text[]): DOMRect[] =>
		nodes.flatMap((node) => {
			const range = document.createRange();
			range.selectNodeContents(node);
			return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
		});
	/** 글 조각들이 놓인 줄의 수. 글 조각의 위쪽이 그 줄의 첫 조각보다 줄 높이의 절반 넘게 아래면 새 줄이다 */
	const linesOf = (fragments: readonly DOMRect[], lineHeight: number): number => {
		const tops = fragments.map((r) => r.top / scale).toSorted((a, b) => a - b);
		let lines = 0;
		let lineTop = Number.NEGATIVE_INFINITY;
		for (const top of tops) {
			if (top - lineTop < lineHeight / 2) continue;
			lines += 1;
			lineTop = top;
		}
		return lines;
	};
	for (const [el, nodes] of texts) {
		if (el.clientWidth <= 0) continue;
		const style = getComputedStyle(el);
		const fontSize = Number.parseFloat(style.fontSize);
		const lineHeight = style.lineHeight === 'normal' ? fontSize * 1.2 : Number.parseFloat(style.lineHeight);
		const fragments = fragmentsOf(nodes);
		const lines = linesOf(fragments, lineHeight);
		const wide = el.scrollWidth > el.clientWidth + 1;
		// 세로로 잘라 내는 상자(overflow-y 가 visible 이 아님)는 여유 없이 본다. 줄이 들 자리는 글이 시작하는 자리(위 안여백 아래)부터
		// 잘라 내는 아래 가장자리까지이고, 줄마다 줄 높이와 글자 크기 가운데 큰 것이 들어야 한다(반올림에 1px). 위 안여백이 줄 자리를
		// 줄인 상자(줄 72px, 상자 72 가운데 안여백 24)와 글자가 줄보다 큰 상자(글자 80px·줄 48px, 상자 48)는 글자를 잘라 내 걸린다.
		// 글자 크기는 글자의 높이(em 상자)라, 줄 높이를 글자보다 조금 넓게 잡은 상자(글자 64px·줄 70.4px, 상자 70)는 든다.
		const clips = style.overflowY !== 'visible';
		const room = el.clientHeight - Number.parseFloat(style.paddingTop);
		// 줄 높이가 normal 이면 그 값은 글꼴이 정해 어림할 수 없다(글자 40px 에 48px, 100px 에 119px 로 1.2 배보다 낮을 수 있다).
		// 그래서 셈 대신 글 조각(글자 상자)이 잘라 내는 가장자리(안여백 상자의 위아래) 안에 드는지를 잰다. normal 의 줄은 글자 상자를
		// 담으므로, 줄이 다 드는 상자의 글 조각은 늘 안에 든다(글자 100px 두 줄, 높이를 글에 맡긴 상자 238). 글꼴이 정한 줄보다 낮은
		// 상자는 글 조각이 아래 가장자리를 넘어 걸린다(글자 48px 한 줄, 상자 50). 자리는 그 요소의 화면 배율(k)로 맞춘다
		const box = el.getBoundingClientRect();
		const k = el.offsetHeight > 0 ? box.height / el.offsetHeight : scale;
		const clipTop = box.top + el.clientTop * k;
		const clipBottom = clipTop + el.clientHeight * k;
		const cut = fragments.some((r) => r.top < clipTop - k || r.bottom > clipBottom + k);
		const clipped = style.lineHeight === 'normal' ? cut : lines * Math.max(lineHeight, fontSize) > room + 1;
		// 잘라 내지 않는 상자는 세로로 1px 넘게 넘치면 넘침이다. 다만 상자가 글의 줄 상자를 모두 담고(줄 수 × 줄 높이, 반올림에 1px)
		// 넘친 것이 글자 크기의 절반 이하면 둔다: 줄 높이를 글자보다 좁게 잡은 제목은 글자의 상자가 마지막 줄 상자를 조금 넘을 뿐 잘리거나
		// 밀려나지 않는다. Chrome 에서 잰 그런 제목은 1~3px 넘쳤다(글자 64px·줄 70.4px 상자 70 에 글 73, 80px·88px 상자 88 에 글 91,
		// 80px·92px 상자 92 에 글 93). 줄이 하나 더 생기면(글 132, 상자 44, 줄 셋) 걸린다
		const excess = el.scrollHeight - el.clientHeight;
		const holdsLines = el.clientHeight >= lines * lineHeight - 1;
		const spills = excess > 1 && !(holdsLines && excess <= Math.max(1, fontSize / 2));
		const tall = clips ? clipped : spills;
		if (wide || tall) {
			problems.push(`${name(el)} 의 글이 상자를 넘친다(글 ${el.scrollWidth}×${el.scrollHeight}, 상자 ${el.clientWidth}×${el.clientHeight})`);
		}
	}
	return problems;
};

const [START, MIDDLE, END] = Progress.STEPS;

/** 검사가 내주는 자리(세대 폴더와 매체)의 요청인지. 그 밖의 요청(브라우저가 스스로 청하는 것)은 세지 않는다 */
const isOurs = (url: string): boolean => {
	const path = new URL(url).pathname;
	return path.startsWith('/g/') || path.startsWith('/media/');
};

/** 모든 길을 찍는다. 그리지 못하면 그 까닭을 글로 가진 오류를 던진다(render 가 잡아 그 캔버스의 실패로 적는다) */
async function draw(context: BrowserContext, url: string, canvas: Canvas, codec: PngCodec): Promise<Drawn> {
	if (START === undefined || MIDDLE === undefined || END === undefined) throw new Error('찍을 진행도가 셋이 아니다');
	// 받지 못한 파일과 페이지 오류. 캡처 창구는 받지 못한 테마 스타일·글꼴을 알리지 않으므로 요청을 직접 듣는다
	const problems: string[] = [];
	const watch = (page: Page): void => {
		page.on('pageerror', (error) => problems.push(`페이지 오류: ${error.message}`));
		page.on('response', (response) => {
			if (response.status() >= 400 && isOurs(response.url())) {
				problems.push(`받지 못한 파일(${response.status()}): ${new URL(response.url()).pathname}`);
			}
		});
		page.on('requestfailed', (request) => {
			if (isOurs(request.url())) {
				problems.push(`끊긴 요청(${request.failure()?.errorText ?? '까닭 모름'}): ${new URL(request.url()).pathname}`);
			}
		});
	};
	const settle = async (page: Page, at: number | null): Promise<number> => {
		const settled = await page.evaluate(settleInPage, at);
		if (typeof settled === 'string') throw new Error(at === null ? settled : `정지 자리 ${at}: ${settled}`);
		const images = await page.waitForFunction(imagesInPage, undefined, { timeout: IMAGE_TIMEOUT });
		// 빈 목록도 참이라, 받는 중(null)이 아니게 된 때 끝난다
		const broken = (await images.jsonValue()) ?? [];
		await images.dispose();
		if (broken.length > 0) throw new Error(`받았지만 그리지 못하는 그림이 있다: ${broken.join(', ')}`);
		return settled;
	};
	const open = async (): Promise<Page> => {
		const page = await context.newPage();
		watch(page);
		await page.goto(url);
		const stops = await settle(page, null);
		if (stops !== Progress.STEPS.length) throw new Error(`덱의 정지 자리가 ${Progress.STEPS.length}개가 아니다: ${stops}개`);
		return page;
	};
	const shots: Shot[] = [];
	const shoot = async (page: Page, progress: Progress, route: Route): Promise<Shot> => {
		await page.evaluate(repaintInPage);
		const shot = new Shot(progress, route, codec.decode(await page.screenshot()));
		shots.push(shot);
		return shot;
	};
	const overflows: CanvasOverflow[] = [];
	const measure = async (page: Page, shot: Shot): Promise<void> => {
		const found = await page.evaluate(overflowsInPage, { w: canvas.width, h: canvas.height });
		if (typeof found === 'string') throw new Error(found);
		if (found.length > 0) overflows.push(new CanvasOverflow(canvas, shot.progress, shot.screen, found.map((line) => Detail.of(line))));
	};

	const walk = await open();
	await measure(walk, await shoot(walk, START, new Walked()));
	await settle(walk, 1);
	await measure(walk, await shoot(walk, MIDDLE, new Walked()));
	await settle(walk, 2);
	await measure(walk, await shoot(walk, END, new Walked()));
	await settle(walk, 1);
	await shoot(walk, MIDDLE, new Rewound());
	await settle(walk, 0);
	await shoot(walk, START, new Rewound());
	await walk.close();

	const jump = await open();
	await settle(jump, 2);
	await shoot(jump, END, new Jumped());
	await settle(jump, 0);
	await shoot(jump, START, new Rewound());
	await settle(jump, 2);
	await shoot(jump, END, new Revisited());
	await settle(jump, 1);
	await shoot(jump, MIDDLE, new Returned());
	await jump.close();

	if (problems.length > 0) throw new Error([...new Set(problems)].join('; '));
	return new Drawn(canvas, shots, overflows);
}

/** Chrome 을 띄운다. 창은 캔버스마다 따로 열고, 기기 배율은 1 이라 찍은 화면의 크기가 논리 캔버스와 같다 */
export async function openPainter(codec: PngCodec): Promise<Painter> {
	const { chromium } = await import('@playwright/test');
	const browser = await chromium.launch({ channel: 'chrome' });
	return {
		async render(url, canvas) {
			const context = await browser.newContext({ viewport: { width: canvas.width, height: canvas.height }, deviceScaleFactor: 1 });
			try {
				return await draw(context, url, canvas, codec);
			} catch (error) {
				// 장면 하나가 그려지지 않아도 검사 전체는 이어 간다
				return new RenderFailed(canvas, Detail.of(error instanceof Error ? error.message : String(error)));
			} finally {
				await context.close();
			}
		},
		close: () => browser.close()
	};
}
