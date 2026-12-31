import type { MountedSceneModule } from './mount.client.ts';

// 장면을 그리지 못한 구간에 장면 대신 놓는 상자. 덱 길이 구간을 올릴 때 쓴다(segment-screen.client.ts).

/**
 * 장면을 그리지 못한 구간에 장면 대신 놓는 상자. 제목 줄과, 있으면 그 아래 작은 글의 까닭 줄을 적는다. 상자의 종류는 attribute
 * (data-*)에 장면 id 로 단다. update 할 것이 없고, destroy 하면 상자를 뗀다
 */
const sceneBox = (target: HTMLElement, attribute: string, id: string, heading: string, detail: string | null, segmentId?: string): MountedSceneModule => {
	const doc = target.ownerDocument;
	const box = doc.createElement('div');
	const line = (text: string, font: string): void => {
		const p = doc.createElement('p');
		p.style.margin = '0';
		p.style.font = font;
		p.textContent = text;
		box.append(p);
	};
	box.setAttribute(attribute, id);
	if (segmentId) box.dataset.unmigratedSegment = segmentId;
	box.style.position = 'absolute';
	box.style.inset = '48px';
	box.style.display = 'flex';
	box.style.flexDirection = 'column';
	box.style.alignItems = 'center';
	box.style.justifyContent = 'center';
	box.style.gap = '12px';
	box.style.padding = '48px';
	box.style.boxSizing = 'border-box';
	box.style.border = '2px dashed #9ca3af';
	box.style.color = '#4b5563';
	box.style.background = '#f9fafb';
	box.style.textAlign = 'center';
	line(heading, '600 32px/1.4 system-ui, sans-serif');
	if (detail !== null) line(detail, '400 22px/1.5 system-ui, sans-serif');
	target.append(box);
	return { update: () => {}, destroy: () => box.remove() };
};

/** 장면이 deck 메시지에 없는 구간의 상자. 장면 id 를 적는다 */
export const missingBox = (target: HTMLElement, id: string): MountedSceneModule =>
	sceneBox(target, 'data-missing-scene', id, `컴포넌트가 없습니다: ${id}`, null);

/** 장면 판으로 props 를 옮기지 못한 구간의 상자. 장면 id 와 옮기지 못한 까닭을 적는다 */
export const unmigratedBox = (target: HTMLElement, id: string, reason: string, segmentId?: string): MountedSceneModule =>
	sceneBox(target, 'data-unmigrated-scene', id, `슬라이드를 그리지 못했습니다: ${id}`, reason, segmentId);
