import { Detail } from './deck.values.ts';
import { SceneName } from './scene-input.values.ts';
import { giveEffect, HELD_MEDIA } from './held-style.client.ts';
import type { SceneChunks } from './load.model.ts';
import { errorMessage, readSceneModule, sceneIdOfModule, type SceneModule } from './message.wire.ts';
import type { MountedSceneModule, StageFrame } from './mount.client.ts';
import { SETTLE_TIMEOUT_MS } from './ready.client.ts';
import { SettleCancelled, SettleFailed, SettleTimedOut, Settled, type SettleResult } from './ready.model.ts';
import { canvasesIn, loseWebGLContexts } from './webgl.client.ts';

// 장면 하나를 무대에 놓는 일의 조각. load 길과 덱 길이 함께 쓴다.
// 청크를 불러 장면 id 를 보고 장면 스타일을 걸어 다 읽히기를 기다린다(prepareScene. 테마를 실은 load 는 그 사이에 테마를 정하려고
// importScene 과 styleScene 으로 나눠 부른다), 놓은 장면을 거둔다(removePlaced. 올라오지
// 못한 장면의 틀은 discardFrame), 준비됨(settle)의 결과로 답한다(answerSettle). 장면을 내리는 길은 이 둘뿐이고, 둘 다 그 틀 안
// 캔버스의 WebGL 컨텍스트를 놓는다.

/** 불러와 스타일까지 건, 아직 mount 하지 않은 장면 */
export type Prepared = { readonly module: SceneModule; readonly links: readonly HTMLLinkElement[] };

/** 무대에 놓은 장면: mount 한 장면, 그 무대 틀, 그 장면에 건 스타일 */
export type Placed = { readonly mounted: MountedSceneModule; readonly frame: StageFrame; readonly links: readonly HTMLLinkElement[] };

export type PlaceOptions = {
	readonly doc: Document;
	/** 장면 청크를 불러온다 */
	importChunk(url: string): Promise<unknown>;
	/** 문서에 건 스타일이 읽히면 끝난다. 읽지 못하면 거절한다 */
	styleLoaded(link: HTMLLinkElement): Promise<void>;
};

/**
 * 덱의 구간 하나의 장면을 불러오는 일(청크와 장면 스타일)의 시간 한도(ms). 불러오기를 시작한 때부터 센다. 준비됨의 한도
 * (SETTLE_TIMEOUT_MS)는 그린 뒤부터 세므로, 그리기 전의 불러오기는 이 한도가 따로 끝낸다
 */
export const LOAD_TIMEOUT_MS = 15_000;

export const detachLinks = (links: readonly HTMLLinkElement[]): void => {
	for (const link of links) link.remove();
};

/** 장면 코드가 scene.id 를 바꿀 수 있어, 불러온 장면과 같은지 여러 번 본다 */
export const sameSceneOrThrow = (module: SceneModule, name: SceneName): void => {
	const id = sceneIdOfModule(module);
	if (id !== name.text) {
		throw new Error(`장면 청크의 scene.id(${id ?? '없음'})가 불러온 장면(${name.text})과 다르다`);
	}
};

/** 스타일 하나가 읽히기를 기다려 효력을 준다. 그 사이 뗀 링크에는 시트가 없다 */
const readStyle = async (o: PlaceOptions, link: HTMLLinkElement): Promise<void> => {
	await o.styleLoaded(link);
	if (link.sheet !== null) giveEffect(link.sheet);
};

/**
 * 장면 스타일을 걸고 다 읽히기를 기다린다. 기다리는 동안 그 일을 그만두면(signal) 바로 떼고 null 을 돌려준다. 여러 구간의 스타일을 함께
 * 받으므로 효력을 막아 걸고 저마다 읽히는 대로 효력을 준다. 그러지 않으면 WebKit 이 옆 구간의 스타일을 받는 동안 지금 구간의 스타일을
 * 쓰지 않는다(held-style.client.ts). Chrome 은 효력 없는 스타일을 가장 늦게 받으므로 받는 순위를 올려 둔다
 */
const attachStyles = async (o: PlaceOptions, scene: SceneChunks, signal: AbortSignal): Promise<HTMLLinkElement[] | null> => {
	const links = scene.css.map((url) => {
		const link = o.doc.createElement('link');
		link.rel = 'stylesheet';
		link.media = HELD_MEDIA;
		link.fetchPriority = 'high';
		link.href = url.href;
		link.dataset.sceneStyle = scene.name.text;
		o.doc.head.append(link);
		return link;
	});
	let onAbort = (): void => {};
	const cancelled = new Promise<null>((resolve) => {
		onAbort = () => {
			detachLinks(links);
			resolve(null);
		};
	});
	signal.addEventListener('abort', onAbort, { once: true });
	try {
		return await Promise.race([Promise.all(links.map((link) => readStyle(o, link))).then(() => links), cancelled]);
	} catch (error) {
		detachLinks(links);
		throw error;
	} finally {
		signal.removeEventListener('abort', onAbort);
	}
};

/** 불러온 청크를 장면 모듈로 읽어 장면 id 를 본다. 모듈이 아니거나 장면이 다르면 던진다 */
const checkedModule = (module: SceneModule | null, name: SceneName): SceneModule => {
	if (module === null) throw new Error('장면 청크가 mount 와 configureMedia 함수를 내보내지 않는다');
	sameSceneOrThrow(module, name);
	return module;
};

/** 장면 스타일을 다 읽은 뒤: 그 일을 그만두었으면 건 스타일을 떼고 null 이다. 장면 id 를 다시 보고, 다르면 건 스타일을 떼고 던진다 */
const styled = (module: SceneModule, scene: SceneChunks, links: HTMLLinkElement[], signal: AbortSignal): Prepared | null => {
	if (signal.aborted) {
		detachLinks(links);
		return null;
	}
	try {
		sameSceneOrThrow(module, scene.name);
	} catch (error) {
		detachLinks(links);
		throw error;
	}
	return { module, links };
};

/**
 * 장면 청크를 불러 장면 id 를 보고 스타일을 걸어 기다린다. scene.id 는 청크를 불러온 그 차례(스타일을 걸기 바로 앞)와 스타일을 기다린
 * 뒤에 본다(mount 바로 앞에서 한 번 더 보는 것은 부른 쪽이다). 그 일을 그만두었으면 건 스타일을 떼고 null 을 돌려준다. 불러오지 못하거나
 * 장면이 다르면 던진다(건 스타일은 뗀다)
 */
export async function prepareScene(o: PlaceOptions, scene: SceneChunks | SceneName, signal: AbortSignal): Promise<Prepared | null> {
	if (scene instanceof SceneName) {
		// 내장 장면은 이름으로 모듈을 찾는다. 스타일은 문서에 묶였으므로 걸거나 떼지 않는다.
		const module = readSceneModule(await o.importChunk(scene.text));
		return signal.aborted ? null : { module: checkedModule(module, scene), links: [] };
	}
	const module = readSceneModule(await o.importChunk(scene.js.href));
	if (signal.aborted) return null;
	const checked = checkedModule(module, scene.name);
	const links = await attachStyles(o, scene, signal);
	return links === null ? null : styled(checked, scene, links, signal);
}

/**
 * 장면 청크를 불러 장면 id 를 본다. 문서는 바꾸지 않는다. 그 일을 그만두었으면 null 이다. 불러오지 못하거나 장면이 다르면 던진다.
 * 청크와 장면 스타일 사이에 다른 일(load 길의 테마)을 기다릴 때 prepareScene 대신 styleScene 과 함께 쓴다
 */
export async function importScene(o: PlaceOptions, scene: SceneChunks, signal: AbortSignal): Promise<SceneModule | null> {
	const module = readSceneModule(await o.importChunk(scene.js.href));
	if (signal.aborted) return null;
	return checkedModule(module, scene.name);
}

/**
 * importScene 으로 불러온 장면의 스타일을 걸어 다 읽히기를 기다린다. 그 사이 다른 일을 기다렸으므로 스타일을 걸기 바로 앞에서 장면 id 를
 * 다시 보고, 기다린 뒤에도 본다. 그 일을 그만두었으면 건 스타일을 떼고 null 이다. 읽지 못하거나 장면이 다르면 건 스타일을 떼고 던진다
 */
export async function styleScene(o: PlaceOptions, scene: SceneChunks, module: SceneModule, signal: AbortSignal): Promise<Prepared | null> {
	if (signal.aborted) return null;
	sameSceneOrThrow(module, scene.name);
	const links = await attachStyles(o, scene, signal);
	return links === null ? null : styled(module, scene, links, signal);
}

/**
 * 놓은 장면을 거둔다. 장면의 destroy 는 플레이어가 건 스타일을 지우지 않으므로 여기서 뗀다. 무대 틀 안 캔버스의 WebGL 컨텍스트는
 * destroy 가 끝난 뒤 놓는다(캔버스는 destroy 가 떼기 전에 모은다).
 * destroy 가 던져도 거두기는 끝까지 하고 그 오류는 적어 두기만 한다. 부른 쪽의 답(실패의 까닭, 다음 장면)을 바꾸지 않는다
 */
export function removePlaced(placed: Placed): void {
	const canvases = canvasesIn(placed.frame.target);
	try {
		placed.mounted.destroy();
	} catch (error) {
		console.error('장면의 destroy 가 실패했다', error);
	} finally {
		loseWebGLContexts(canvases);
		placed.frame.remove();
		detachLinks(placed.links);
	}
}

/** 장면이 올라오지 못한(mount 가 던진) 무대 틀을 거둔다. 그 사이 장면이 만든 WebGL 컨텍스트를 놓고, 틀과 건 스타일을 뗀다 */
export function discardFrame(frame: StageFrame, links: readonly HTMLLinkElement[]): void {
	loseWebGLContexts(canvasesIn(frame.target));
	frame.remove();
	detachLinks(links);
}

/** 약속이 끝나면 준비됨, 거절하면 그 까닭의 실패다(load 길은 프레임과 글꼴을 기다리지 않는다) */
export const settleOn = (drawn: Promise<unknown>): Promise<SettleResult> =>
	drawn.then(
		() => new Settled(),
		(error: unknown) => new SettleFailed(Detail.of(errorMessage(error)))
	);

/** settle 의 결과가 실패이면 답에 실을 까닭이다. 실패면 그 까닭, 시간 넘김이면 한도를 적은 글이다. 준비됨과 취소는 null 이다 */
export function settleFailureText(result: SettleResult): string | null {
	if (result instanceof SettleFailed) return result.detail.text;
	if (result instanceof SettleTimedOut) return `${SETTLE_TIMEOUT_MS / 1000}초 안에 준비되지 않았다(장면의 준비 약속, 문서의 글꼴, 프레임 둘)`;
	if (result instanceof Settled || result instanceof SettleCancelled) return null;
	const unreachable: never = result;
	return unreachable;
}

/**
 * settle 의 결과로 답한다. 준비됨이면 done 을, 실패면 discard 로 그 장면을 거둔 뒤 까닭을 실은 failed 를 보낸다.
 * 시간 넘김은 그린 화면을 둔 채 failed 를 보낸다. 취소면 답하지 않는다(뒤 이동이 답한다)
 */
export function answerSettle<R>(
	result: SettleResult,
	reply: (message: R) => void,
	done: R,
	failed: (message: string) => R,
	discard: () => void
): void {
	if (result instanceof Settled) {
		reply(done);
		return;
	}
	const text = settleFailureText(result);
	if (text === null) return;
	if (result instanceof SettleFailed) discard();
	reply(failed(text));
}
