import type { TraceJson } from './ports.ts';

// 한 획은 안팎 두 선으로 그린다. 앞에서 그린 점을 다시 문자열로 만들지 않고 새로 온 점만 잇는다.
export function createInk(doc: Document) {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = doc.createElementNS(ns, 'svg');
	svg.setAttribute('preserveAspectRatio', 'none');
	const show = (data: TraceJson): void => {
		if (data.kind === 'clear') svg.replaceChildren();
		if (data.kind === 'undo') svg.lastElementChild?.remove();
		if (!('points' in data)) return;
		if (data.kind === 'start') {
			const group = doc.createElementNS(ns, 'g');
			group.append(doc.createElementNS(ns, 'polyline'), doc.createElementNS(ns, 'polyline'));
			svg.append(group);
		}
		const line = svg.lastElementChild;
		if (!line) return;
		for (const path of line.querySelectorAll('polyline')) {
			for (const { x, y } of data.points) {
				const point = svg.createSVGPoint();
				point.x = x;
				point.y = y;
				// 한 번만 찍은 점도 끝이 둥근 선으로 보인다.
				if (!path.points.length) path.points.appendItem(point);
				path.points.appendItem(point);
			}
		}
	};
	return { svg, show };
}
