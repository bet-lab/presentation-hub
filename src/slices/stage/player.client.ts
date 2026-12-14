import { BootRejected, type Boot } from './boot.model.ts';
import { readBoot } from './boot.wire.ts';
import type { LoadSeq } from './canvas.values.ts';
import { LoadRejected, ReplyTarget, type Load } from './load.model.ts';
import {
	errorMessage,
	failedJson,
	mountedJson,
	readLoad,
	readSceneModule,
	sceneIdOfModule,
	rejectionMessage,
	sceneInputJson,
	type PlayerReplyJson,
	type SceneModule
} from './message.wire.ts';
import { createStageFrame, mountSceneModule, type MountedSceneModule, type StageFrame } from './mount.client.ts';

// 플레이어. 부모 창(허브 화면)이 보낸 load 를 받아 장면 청크를 불러오고, 스타일을 건 뒤 무대에 mount 한다.
// 가장 큰 seq 의 load 만 화면에 올리고, 늦게 끝난 앞 load 의 결과는 버린다. 닫은 뒤에는 아무것도 올리지 않고 답하지 않는다.

export type PlayerMessageEvent = { readonly data: unknown; readonly origin: string; readonly source: unknown };

/** 플레이어가 쓰는 창의 면. 실제 Window 가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다. */
export type PlayerWindow = {
	readonly parent: { postMessage(message: unknown, targetOrigin: string): void };
	readonly location: { readonly href: string; readonly origin: string };
	readonly innerWidth: number;
	readonly innerHeight: number;
	addEventListener(type: 'message', listener: (event: PlayerMessageEvent) => void): void;
	addEventListener(type: 'resize', listener: () => void): void;
	removeEventListener(type: 'message', listener: (event: PlayerMessageEvent) => void): void;
	removeEventListener(type: 'resize', listener: () => void): void;
};

export type PlayerOptions = {
	root: HTMLElement;
	win: PlayerWindow;
	resolver: (ref: string) => string;
	/** 장면 청크를 불러온다. 주소는 이미 확인한 같은 출처의 /g/<세대 id>/ 아래다 */
	importChunk(url: string): Promise<unknown>;
	/** 문서에 건 스타일이 읽히면 끝난다. 읽지 못하면 거절한다 */
	styleLoaded(link: HTMLLinkElement): Promise<void>;
};

type Shown = { mounted: MountedSceneModule; frame: StageFrame; links: HTMLLinkElement[] };
/** 걸었지만 아직 다 읽히지 않은 스타일. 그 스타일을 건 load 가 가진다 */
type Staging = { links: HTMLLinkElement[]; cancel(): void };

export function createPlayer(o: PlayerOptions): { close(): void } {
	const doc = o.root.ownerDocument;
	let latest: LoadSeq | null = null;
	let shown: Shown | null = null;
	let staging: Staging | null = null;
	let closed = false;

	const reply = (message: PlayerReplyJson): void => o.win.parent.postMessage(message, o.win.location.origin);
	/** 이 load 를 이어서 올려도 된다. 닫았거나 더 새 load 가 왔으면 아니다 */
	const live = (load: Load): boolean => !closed && (latest === null || !latest.isAfter(load.seq));
	const detach = (links: readonly HTMLLinkElement[]): void => {
		for (const link of links) link.remove();
	};
	// 앞 load 가 기다리던 스타일은 다음 load 가 오거나 닫을 때 바로 뗀다
	const dropStaging = (): void => {
		if (staging === null) return;
		const last = staging;
		staging = null;
		detach(last.links);
		last.cancel();
	};

	// 장면의 destroy 는 플레이어가 건 스타일을 지우지 않으므로 여기서 뗀다.
	// destroy 가 던져도 거두기는 끝까지 하고 그 오류는 적어 두기만 한다. 부른 쪽의 답(실패의 까닭, 다음 장면)을 바꾸지 않는다
	const clear = (): void => {
		if (shown === null) return;
		const last = shown;
		shown = null;
		try {
			last.mounted.destroy();
		} catch (error) {
			console.error('장면의 destroy 가 실패했다', error);
		} finally {
			last.frame.remove();
			detach(last.links);
		}
	};

	/** 스타일을 걸고 다 읽히기를 기다린다. 기다리는 동안 다음 load 가 오거나 닫으면 떼고 null 을 돌려준다 */
	const attachStyles = async (load: Load): Promise<HTMLLinkElement[] | null> => {
		const links = load.scene.css.map((url) => {
			const link = doc.createElement('link');
			link.rel = 'stylesheet';
			link.href = url.href;
			link.dataset.sceneStyle = load.scene.name.text;
			doc.head.append(link);
			return link;
		});
		let cancel = (): void => {};
		const cancelled = new Promise<null>((resolve) => {
			cancel = () => resolve(null);
		});
		const mine: Staging = { links, cancel };
		staging = mine;
		try {
			return await Promise.race([Promise.all(links.map((link) => o.styleLoaded(link))).then(() => links), cancelled]);
		} catch (error) {
			detach(links);
			throw error;
		} finally {
			if (staging === mine) staging = null;
		}
	};

	const sameSceneOrThrow = (module: SceneModule, load: Load): void => {
		const id = sceneIdOfModule(module);
		if (id !== load.scene.name.text) {
			throw new Error(`장면 청크의 scene.id(${id ?? '없음'})가 불러온 장면(${load.scene.name.text})과 다르다`);
		}
	};

	const show = async (load: Load): Promise<void> => {
		let links: HTMLLinkElement[] = [];
		let frame: StageFrame | null = null;
		let mine: Shown | null = null;
		try {
			const module = readSceneModule(await o.importChunk(load.scene.js.href));
			if (!live(load)) return;
			if (module === null) throw new Error('장면 청크가 mount 와 configureMedia 함수를 내보내지 않는다');
			// scene.id 는 세 번 본다. 장면 코드(앞 장면의 destroy, configureMedia, 기다리는 사이에 도는 코드)가
			// 그 값을 바꿀 수 있어서다. 스타일을 걸기 전, 스타일을 기다린 뒤 앞 장면을 거두기 전(바뀌었으면 그리던
			// 장면을 그대로 둔다), 그리고 mount 를 부르기 바로 앞이다
			sameSceneOrThrow(module, load);
			const attached = await attachStyles(load);
			if (attached === null) return;
			links = attached;
			if (!live(load)) {
				detach(links);
				return;
			}
			sameSceneOrThrow(module, load);
			// 같은 장면이어도 앞의 것을 destroy 하고 새 청크로 다시 mount 한다
			clear();
			frame = createStageFrame(o.root, o.win, load.input.canvas);
			const mounted = mountSceneModule(frame.target, module, sceneInputJson(load.input), o.resolver, (m) =>
				sameSceneOrThrow(m, load)
			);
			mine = { mounted, frame, links };
			shown = mine;
			await mounted.ready;
			if (live(load)) reply(mountedJson(load.target()));
		} catch (error) {
			// 이 load 가 올린 것은 거둔다. 더 새 load 가 이미 갈아 끼웠거나 닫았으면 둘 다 할 일이 없다
			if (mine === null) {
				frame?.remove();
				detach(links);
			} else if (shown === mine) {
				clear();
			}
			if (live(load)) reply(failedJson(load.target(), errorMessage(error)));
		}
	};

	const onMessage = (event: PlayerMessageEvent): void => {
		if (event.source !== o.win.parent || event.origin !== o.win.location.origin) return;
		const read = readLoad(event.data, o.win.location.href);
		if (read instanceof LoadRejected) {
			const target = read.replyTo;
			if (target instanceof ReplyTarget && (latest === null || target.seq.isAfter(latest))) {
				latest = target.seq;
				dropStaging();
				reply(failedJson(target, rejectionMessage(read)));
			}
			return;
		}
		if (latest !== null && !read.seq.isAfter(latest)) return;
		latest = read.seq;
		dropStaging();
		void show(read);
	};

	const onResize = (): void => shown?.frame.fit();

	o.win.addEventListener('message', onMessage);
	o.win.addEventListener('resize', onResize);
	return {
		close: () => {
			closed = true;
			o.win.removeEventListener('message', onMessage);
			o.win.removeEventListener('resize', onResize);
			dropStaging();
			clear();
		}
	};
}

/**
 * 문서의 부트 값(<script type="application/json" id="ph-boot">). 없으면 embed 와 글꼴 한도 15초다.
 * 틀린 부트 값은 허브 서버(작업 6)나 시험이 넣은 값의 결함이라 던진다. 기본값으로 가면 present·capture 를 뜻한 문서가
 * embed 로 떠서 결함이 숨기 때문이다. 플레이어는 시작하지 않고, 까닭은 문서의 콘솔에 남는다.
 */
export function documentBoot(doc: Document): Boot {
	const script = doc.querySelector('script#ph-boot[type="application/json"]');
	const read = readBoot(script === null ? null : (script.textContent ?? ''));
	if (read instanceof BootRejected) {
		throw new Error(`부트 값(#ph-boot)의 칸이 맞지 않다: ${read.fields.map((f) => f.text).join(', ')}`);
	}
	return read;
}

/** 문서에 건 스타일이 읽히기를 기다린다 */
function linkLoaded(link: HTMLLinkElement): Promise<void> {
	if (link.sheet !== null) return Promise.resolve();
	return new Promise((resolve, reject) => {
		link.addEventListener('load', () => resolve(), { once: true });
		link.addEventListener('error', () => reject(new Error(`장면 스타일을 불러오지 못했다: ${link.href}`)), {
			once: true
		});
	});
}

/** 플레이어 문서의 진입점이 부른다. 장면 청크는 이 한 곳의 import() 로 불러온다. */
export function startPlayer(root: HTMLElement, win: Window, resolver: (ref: string) => string): void {
	createPlayer({
		root,
		win,
		resolver,
		importChunk: (url) => import(/* @vite-ignore */ url),
		styleLoaded: linkLoaded
	});
}
