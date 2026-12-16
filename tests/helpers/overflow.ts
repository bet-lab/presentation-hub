import type { Frame } from '@playwright/test';

/**
 * 보이는 구간의 장면이 넘치는 곳. 장면 뿌리는 캔버스와 같은 상자여야 하고, 그 안의 요소는 캔버스 밖으로 나가지 않으며, 글이 든 요소는
 * 제 상자 밖으로 글이 넘치지 않는다. 장면 뿌리 안에서 일부러 잘라 보이는 창(overflow 가 visible 이 아닌 조상) 안의 요소는 자리를 재지
 * 않고 글만 본다(패닝 보드의 보드처럼 창 밖에 놓인 부분이 있는 것이 그 장면의 모양이다). 자리는 논리 캔버스 px 로 잰다.
 * frame 은 플레이어 문서다(허브 화면의 iframe 이거나 발표 주소의 문서 자체)
 */
export const overflowsOf = (frame: Frame, height: number): Promise<string[]> =>
	frame.evaluate(
		({ w, h }) => {
			const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
			const root = shown?.firstElementChild?.firstElementChild;
			if (shown === undefined || !(root instanceof HTMLElement)) return ['보이는 장면이 없다'];
			const box = shown.getBoundingClientRect();
			const scale = box.width / w;
			const at = (el: Element) => {
				const r = el.getBoundingClientRect();
				return { left: (r.left - box.left) / scale, top: (r.top - box.top) / scale, right: (r.right - box.left) / scale, bottom: (r.bottom - box.top) / scale };
			};
			const name = (el: Element): string =>
				[el.tagName.toLowerCase(), ...[...el.classList].filter((c) => !c.startsWith('svelte-'))].join('.');
			const problems: string[] = [];
			const whole = at(root);
			if ([whole.left, whole.top, whole.right - w, whole.bottom - h].some((d) => Math.abs(d) > 0.5)) {
				problems.push(`장면 뿌리가 캔버스와 다르다: ${JSON.stringify(whole)}`);
			}
			const cropped = (el: Element): boolean => {
				for (let p = el.parentElement; p !== null && p !== root; p = p.parentElement) {
					const style = getComputedStyle(p);
					if (style.overflowX !== 'visible' || style.overflowY !== 'visible') return true;
				}
				return false;
			};
			for (const el of root.querySelectorAll('*')) {
				const r = at(el);
				const sized = r.right - r.left > 0 && r.bottom - r.top > 0;
				if (sized && !cropped(el) && (r.left < -0.5 || r.top < -0.5 || r.right > w + 0.5 || r.bottom > h + 0.5)) {
					problems.push(`${name(el)} 가 캔버스 밖으로 나간다: ${JSON.stringify(r)}`);
				}
				const text = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
				if (text && el.clientWidth > 0 && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
					problems.push(`${name(el)} 의 글이 상자를 넘친다: ${el.scrollWidth}×${el.scrollHeight} > ${el.clientWidth}×${el.clientHeight}`);
				}
			}
			return problems;
		},
		{ w: 1280, h: height }
	);

/**
 * 패닝 보드의 보드(.board)가 세로로 자르는 칸. 보드는 칸을 가로로 옮겨 보이므로 위의 넘침 판정은 보드 안의 자리를 재지 않는다. 그래서
 * 보드와 가로로 겹쳐 보이는 칸(.station)마다 위·아래가 보드의 위·아래 안에 있는지 따로 잰다. 보이는 구간의 장면에 보드가 없으면 그것을
 * 알린다. 자리는 논리 캔버스 px 로 잰다
 */
export const boardClipsOf = (frame: Frame): Promise<string[]> =>
	frame.evaluate(
		({ w }) => {
			const shown = [...document.querySelectorAll('.ph-stage')].find((s) => !s.hasAttribute('inert'));
			const board = shown?.querySelector('.board');
			if (shown === undefined || board === null || board === undefined) return ['보이는 장면에 보드가 없다'];
			const scale = shown.getBoundingClientRect().width / w;
			const b = board.getBoundingClientRect();
			const stations = [...board.querySelectorAll('.station')];
			if (stations.length === 0) return ['보드에 칸이 없다'];
			const problems: string[] = [];
			let visible = 0;
			for (const [i, station] of stations.entries()) {
				const r = station.getBoundingClientRect();
				if (r.right <= b.left || r.left >= b.right) continue;
				visible += 1;
				const above = (b.top - r.top) / scale;
				const below = (r.bottom - b.bottom) / scale;
				if (above > 0.5 || below > 0.5) {
					const px = (v: number) => Math.round(((v - b.top) / scale) * 10) / 10;
					problems.push(`칸 ${i + 1} 이 보드의 위·아래 밖으로 나간다: 위 ${px(r.top)}, 아래 ${px(r.bottom)}, 보드 높이 ${px(b.bottom)}`);
				}
			}
			if (visible === 0) problems.push('보드에 보이는 칸이 없다');
			return problems;
		},
		{ w: 1280 }
	);
