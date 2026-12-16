import { startPresenterLink } from '../../../src/slices/presenter-link/index.ts';

// 발표자 보기. 발표 화면이 보낸 상태를 그대로 그리고 명령만 보낸다. 스스로 자리를 옮기지 않는다.
// 같은 구운 파일이므로 ph-data 를 제가 읽어 data.note 를 글로 그린다.

const output = (testid: string, text: string): HTMLOutputElement => {
	const el = document.createElement('output');
	el.dataset.testid = testid;
	el.textContent = text;
	return el;
};

export function startPresenter(data: Record<string, unknown>): void {
	const view = document.createElement('main');
	view.className = 'probe-presenter';
	const linkView = output('link', '기다리는 중');
	const atView = output('at', '');
	// 받은 상태마다 글이 바뀌는 수신 기록. 같은 자리를 다시 받아도 차례 번호가 달라 기록에 남는다
	const receivedView = output('received', '');
	receivedView.hidden = true;
	let received = 0;
	const note = document.createElement('p');
	note.dataset.testid = 'note';
	note.textContent = typeof data.note === 'string' ? data.note : '';
	view.append(linkView, atView, receivedView, note);
	document.body.append(view);

	const handle = startPresenterLink(window, {
		onState(s) {
			linkView.textContent = s.connected ? '연결됨' : '기다리는 중';
			atView.textContent = String(s.at);
			received += 1;
			receivedView.textContent = `${received} ${s.connected ? '연결됨' : '기다리는 중'} ${s.at}`;
		}
	});

	addEventListener('keydown', (e) => {
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.key === 'ArrowRight' || e.key === ' ') {
			e.preventDefault();
			handle.send('next');
		} else if (e.key === 'ArrowLeft') {
			e.preventDefault();
			handle.send('prev');
		}
	});
}
