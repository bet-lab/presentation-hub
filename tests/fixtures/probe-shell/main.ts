import { readRole } from '../../../src/slices/presenter-link/index.ts';
import type { BootScenes } from '../../../src/slices/stage/index.ts';
import { startPresenter } from './presenter.ts';
import { startStage } from './probe.ts';
import './probe.css';

// 굽기 시험용 셸. 굽기가 이 모듈의 boot 에 구운 장면의 표를 넘긴다.
// 구운 파일 하나가 발표 화면과 발표자 보기를 겸한다. 주소 해시가 발표자 보기(#presenter&s=<토큰>)면 발표자 보기를,
// 아니면 ph-data 의 data.scene 이 가리키는 장면 하나를 그리는 발표 화면을 띄운다.

const fail = (text: string): void => {
	const p = document.createElement('p');
	p.dataset.testid = 'boot-error';
	p.textContent = text;
	document.body.append(p);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

export function boot(scenes: BootScenes): void {
	try {
		const payload: unknown = JSON.parse(document.getElementById('ph-data')?.textContent ?? '{}');
		const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
		const media = isRecord(payload) ? payload.media : undefined;
		if (readRole(location.hash) === 'presenter') return startPresenter(data);
		startStage(scenes, data, media, fail);
	} catch (error) {
		fail(`셸이 장면을 그리지 못했다: ${String(error)}`);
	}
}
