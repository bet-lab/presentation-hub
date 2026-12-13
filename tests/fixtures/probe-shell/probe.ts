import { startStageLink, type StageOrder } from '../../../src/slices/presenter-link/index.ts';
import {
	bakedMediaResolver,
	mountSceneModule,
	type BakedMediaJson,
	type BootScenes,
	type MountedSceneModule,
	type SceneInput
} from '../../../src/slices/stage/index.ts';

// 발표 화면. 정지 자리 셋을 키와 발표자 보기의 명령으로 오가며 구운 장면을 그 자리의 값으로 그린다.
// 발표 화면이 두 창의 정본이다. 자리와 시계를 가지고, 바뀔 때마다 발표자 보기에 상태 전체를 보낸다.

const CANVAS = { width: 1280, height: 720 } as const;
const STOPS = 3;
/** 정지 자리 n 의 장면 시각은 n × 1.0 초다 */
const SECONDS_PER_STOP = 1.0;

const clampAt = (n: number): number => Math.min(Math.max(Math.round(n), 0), STOPS - 1);

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

// 꼴은 bakedMediaResolver 가 다시 본다. 여기서는 객체인지만 가린다
const isMediaTable = (value: unknown): value is BakedMediaJson => isRecord(value);

const output = (testid: string, text: string): HTMLOutputElement => {
	const el = document.createElement('output');
	el.dataset.testid = testid;
	el.textContent = text;
	return el;
};

export function startStage(
	scenes: BootScenes,
	data: Record<string, unknown>,
	media: unknown,
	fail: (text: string) => void
): void {
	const stage = document.createElement('div');
	stage.dataset.testid = 'probe-stage';
	stage.className = 'probe-stage';
	stage.style.width = `${CANVAS.width}px`;
	stage.style.height = `${CANVAS.height}px`;
	document.body.append(stage);

	const id = data.scene;
	// 제 열쇠만 본다. constructor 같은 물려받은 이름은 장면이 아니다
	const scene = typeof id === 'string' && Object.hasOwn(scenes, id) ? scenes[id] : undefined;
	if (scene === undefined) return fail(`구운 장면에 없는 id 다: ${String(id)}`);
	if (!isMediaTable(media)) return fail('구운 HTML 의 매체 표가 없다');
	const props = isRecord(data.props) ? data.props : {};

	const bar = document.createElement('div');
	bar.className = 'probe-bar';
	const atView = output('at', '');
	const openButton = document.createElement('button');
	openButton.type = 'button';
	openButton.dataset.testid = 'open-presenter';
	openButton.textContent = '발표자 보기 열기';
	openButton.hidden = true;
	bar.append(atView, openButton);
	document.body.append(bar);

	let at = 0;
	let clockFrom = Date.now();
	let mounted: MountedSceneModule | null = null;
	// 장면이 마지막으로 받은 입력의 그리기. 처음에는 mount 의 ready 다
	let latest: Promise<unknown> = Promise.resolve();
	// 첫 자리를 다 그리고 처음 publish 했는가. 그 전의 이동은 알리지 않는다
	let started = false;

	const inputAt = (n: number): SceneInput => ({
		progress: n / (STOPS - 1),
		time: n * SECONDS_PER_STOP,
		props,
		phase: 'active',
		mode: 'present',
		seed: 0,
		canvas: CANVAS
	});

	const failed = (error: unknown): void => fail(`장면이 그리지 못했다: ${String(error)}`);

	// 자리를 옮긴다. 바뀌었으면 표식과 장면을 그 자리로 옮기고 참을 돌려준다
	const moveTo = (next: number): boolean => {
		const target = clampAt(next);
		if (target === at) return false;
		at = target;
		atView.textContent = String(at);
		if (mounted !== null) {
			const drawing = Promise.resolve(mounted.update(inputAt(at)));
			latest = drawing;
			drawing.catch(failed);
		}
		return true;
	};

	const apply = (order: StageOrder): void => {
		if (order.action === 'next') moveTo(at + 1);
		else if (order.action === 'prev') moveTo(at - 1);
		else if (order.action === 'goto' && order.at !== undefined) moveTo(order.at);
		else if (order.action === 'resetClock') clockFrom = Date.now();
	};

	const link = startStageLink(window, {
		state: () => ({ at, total: STOPS, time: at * SECONDS_PER_STOP, elapsedMs: Date.now() - clockFrom }),
		// 처리한 뒤 상태 회신은 연결 쪽이 한다
		onCommand: apply
	});

	// 사용자의 키나 클릭 안에서 부른다. 막히면 '발표자 보기 열기' 버튼을 보인다
	const openPresenter = (): void => {
		openButton.hidden = link.openPresenter() !== 'blocked';
	};
	openButton.addEventListener('click', openPresenter);

	addEventListener('keydown', (e) => {
		if (link.isOpenKey(e)) {
			e.preventDefault();
			return openPresenter();
		}
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		const step = e.key === 'ArrowRight' || e.key === ' ' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (step === 0) return;
		e.preventDefault();
		if (!moveTo(at + step)) return;
		// 처음 publish 하기 전에도 옮긴 자리는 해시에 적는다. 그 사이 다시 불러와도 같은 세션과 자리로 선다
		if (started) link.publish();
		else link.remember();
	});

	// 다시 불러온 문서는 주소 해시의 토큰과 자리로 선다. 그 자리를 화면과 영상에 먼저 적용하고, 장면이 그 자리를 다
	// 그린 뒤(ready) 처음 publish 한다. 그 사이 키로 옮겼으면 마지막 이동까지 다 그린 뒤 그 자리 하나만 알린다.
	// 해시는 보내기를 기다리지 않는다. 그 사이의 이동과 발표자 보기 열기도 바로 해시에 적는다(remember, openPresenter).
	// mount 나 그리기가 실패하면 까닭을 적고 알리지 않는다
	at = clampAt(link.initialAt ?? 0);
	atView.textContent = String(at);
	try {
		mounted = mountSceneModule(stage, scene, inputAt(at), bakedMediaResolver(media));
		latest = mounted.ready ?? Promise.resolve();
	} catch (error) {
		return failed(error);
	}
	const settled = async (): Promise<void> => {
		let waited: Promise<unknown>;
		do {
			waited = latest;
			await waited;
		} while (waited !== latest);
	};
	settled().then(() => {
		started = true;
		link.publish();
	}, failed);

	// 시험 고리. 정지 자리와 상관없는 장면 시각을 장면에 넣는다. 같은 시각이 거쳐 온 시각에 따라 다른 프레임을
	// 남기지 않는지 보는 시험만 쓴다. 자리와 발표자 보기에는 손대지 않는다
	Reflect.set(window, '__probeShowTime', (time: number): Promise<void> =>
		mounted === null
			? Promise.reject(new Error('장면이 올라가지 않았다'))
			: Promise.resolve(mounted.update({ ...inputAt(at), time }))
	);
}
