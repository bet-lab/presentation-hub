import { bakedMediaResolver, mountSceneModule, type BootScenes } from '../../../src/slices/stage/index.ts';

// 굽기 시험용 셸. 굽기가 이 모듈의 boot 에 구운 장면의 표를 넘긴다.
// ph-data 의 data.scene 이 가리키는 장면 하나를 그리고, 그 장면이 표에 없으면 까닭을 적고 멈춘다.

const CANVAS = { width: 1280, height: 720 } as const;

const fail = (text: string): void => {
	const p = document.createElement('p');
	p.dataset.testid = 'boot-error';
	p.textContent = text;
	document.body.append(p);
};

export function boot(scenes: BootScenes): void {
	const stage = document.createElement('div');
	stage.dataset.testid = 'probe-stage';
	stage.style.width = `${CANVAS.width}px`;
	stage.style.height = `${CANVAS.height}px`;
	document.body.append(stage);
	try {
		const { data, media } = JSON.parse(document.getElementById('ph-data')?.textContent ?? '{}');
		const id: unknown = data?.scene;
		// 제 열쇠만 본다. constructor 같은 물려받은 이름은 장면이 아니다
		const scene = typeof id === 'string' && Object.hasOwn(scenes, id) ? scenes[id] : undefined;
		if (scene === undefined) return fail(`구운 장면에 없는 id 다: ${String(id)}`);
		const input = { progress: 0, time: 0, props: data.props ?? {}, phase: 'active', mode: 'present', seed: 0, canvas: CANVAS } as const;
		const mounted = mountSceneModule(stage, scene, input, bakedMediaResolver(media));
		mounted.ready?.catch((error: unknown) => fail(`장면이 그리지 못했다: ${String(error)}`));
	} catch (error) {
		fail(`셸이 장면을 그리지 못했다: ${String(error)}`);
	}
}
