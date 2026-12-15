import type { Mount } from '@presentation-hub/scene-kit';

// 글 1 로 올라온다. 첫 update 의 약속은 문서에 late-paint 사건이 올 때까지 끝나지 않고, 끝날 때 글을 0 으로 바꾸고 painted 클래스를
// 건다(그 클래스의 움직임은 시험이 건다). 그 뒤의 update 는 바로 끝난다. 화면은 받은 사건으로만 바뀐다
export const mount: Mount = (target) => {
	const doc = target.ownerDocument;
	const p = doc.createElement('p');
	p.className = 'late';
	p.style.margin = '0';
	p.style.fontSize = '96px';
	p.textContent = '1';
	target.append(p);
	let updates = 0;

	return {
		update() {
			updates += 1;
			if (updates > 1) return undefined;
			return new Promise<void>((resolve) => {
				doc.addEventListener(
					'late-paint',
					() => {
						p.textContent = '0';
						p.classList.add('painted');
						resolve();
					},
					{ once: true }
				);
			});
		},
		destroy() {
			p.remove();
		}
	};
};
