// 시험이 브라우저 창에 두는 값과, 탐침 셸(tests/fixtures/probe-shell)이 시험에 내주는 창구.
declare global {
	// 재생 확인의 결과. advanced 는 재생하는 동안 currentTime 이 앞으로 갔는지, frames 는 그동안 받은 프레임 콜백 수다.
	type PlayResult = { advanced: boolean; frames: number };

	interface Window {
		// 시험이 첫 렌더 뒤 한 번 심는다. 값이 그대로면 그사이 전체 새로고침이 없었다.
		__loadMarker?: string;
		// 시험이 앞 탐색 도중 다음 키를 보낸 순간의 영상 상태
		__seekOverlap?: { seeking: boolean; readyState: number };
		// 구운 탐침의 발표 화면
		__probe: {
			state(): { at: number; ready: boolean; link: 'none' | 'connecting' | 'open'; restart: string };
			// 연결을 닫고, allowLink 가 불릴 때까지 새 제안을 받지 않는다
			dropLink(): void;
			allowLink(): void;
			playCheck(): Promise<PlayResult>;
			lastPlay(): PlayResult | null;
		};
		// 구운 탐침의 발표자 보기. opens 는 연결이 열린 횟수다.
		__presenter: {
			state(): { link: 'connecting' | 'open'; at: number | null; restart: string | null; rev: number; opens: number };
		};
	}
}

export {};
