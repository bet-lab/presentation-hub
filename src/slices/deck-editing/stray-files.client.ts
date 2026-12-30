/**
 * 받는 자리가 아닌 데 놓은 파일을 브라우저가 열어 편집 화면을 떠나지 않게 한다. 받는 자리(무대, 속성의 매체 칸, 창의 칸)는 제 끌기를 먼저
 * 받으므로, 아무도 받지 않은 것만 여기에 온다. 화면 안에서 시작한 끌기는 파일이 아니다.
 */
export function holdStrayFiles(tell: () => void): () => void {
	const events = new AbortController();
	const { signal } = events;
	/** 끌기가 지금 있는 요소. 안쪽으로 넘어갈 때는 그 요소의 dragenter가 먼저 온다 */
	let entered: EventTarget | null = null;
	let refused = false;
	let inner = false;

	const stray = ({ defaultPrevented, dataTransfer, target }: DragEvent) =>
		!inner && !defaultPrevented && !!dataTransfer?.types.includes('Files') && !(target instanceof Element && target.closest('input[type="file"]'));

	function over(event: DragEvent) {
		refused = stray(event);
		if (!refused || !event.dataTransfer) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = 'none';
	}
	window.addEventListener('dragstart', () => { inner = true; }, { signal, capture: true });
	window.addEventListener('dragend', () => { inner = false; }, { signal, capture: true });
	window.addEventListener('dragenter', (event) => { entered = event.target; over(event); }, { signal });
	window.addEventListener('dragover', over, { signal });
	// 받지 않겠다고 답한 자리에 놓으면 drop 대신 놓은 자리가 적힌 dragleave가 온다. 화면을 떠난 것이면 자리가 화면 안이 아니다.
	window.addEventListener('dragleave', ({ target, clientX: x, clientY: y }) => {
		if (target !== entered) return;
		entered = null;
		if (refused && x > 0 && y > 0 && x < innerWidth && y < innerHeight) tell();
		refused = false;
	}, { signal });
	window.addEventListener('drop', (event) => {
		entered = null;
		refused = false;
		if (!stray(event)) return;
		event.preventDefault();
		tell();
	}, { signal });
	return () => events.abort();
}
