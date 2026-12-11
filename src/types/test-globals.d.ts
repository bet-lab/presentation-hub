// 시험이 브라우저 창에 두는 값.
declare global {
	interface Window {
		// 시험이 첫 렌더 뒤 한 번 심는다. 값이 그대로면 그사이 전체 새로고침이 없었다.
		__loadMarker?: string;
	}
}

export {};
