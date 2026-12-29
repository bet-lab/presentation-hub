// TypeScript의 Screen에는 아직 Window Management API가 없다. 창을 옮길 때 쓰는 면만 적는다.
type Display = {
	readonly availLeft: number;
	readonly availTop: number;
	readonly availWidth: number;
	readonly availHeight: number;
	readonly isInternal: boolean;
	readonly isPrimary: boolean;
};
type Displays = { readonly currentScreen: Display; readonly screens: readonly Display[] };
export type PopupOpener = {
	readonly location: { readonly href: string; readonly hash: string };
	readonly screen?: Screen | { readonly isExtended: boolean };
	getScreenDetails?(): Promise<Displays>;
	open(url: string, target: string, features: string): unknown;
};
type Popup = Pick<Window, 'closed' | 'location' | 'outerWidth' | 'outerHeight' | 'moveTo' | 'resizeTo' | 'focus'>;
const isPopup = (value: unknown): value is Popup =>
	typeof value === 'object' && value !== null && 'closed' in value && 'location' in value;

// 탭으로 열면 발표 화면이 가려지고 타이머가 느려져 두 창의 박동이 끊길 수 있다.
const WIDTH = 1100;
const HEIGHT = 760;
const FEATURES = `popup,width=${WIDTH},height=${HEIGHT}`;

// Chromium에서 open이 사용자 입력을 소비하기 전에 권한을 청한다. 응답을 기다렸다 창을 열면 팝업이 막힌다.
function requestScreens(win: PopupOpener): Promise<Displays | null> | null {
	const screen = win.screen;
	if (!screen || !('isExtended' in screen) || !screen.isExtended || !win.getScreenDetails) return null;
	try {
		return win.getScreenDetails().catch(() => null);
	} catch {
		return null;
	}
}

function place(popup: Popup, { currentScreen, screens }: Displays): void {
	const others = screens.filter((s) => s.availLeft !== currentScreen.availLeft || s.availTop !== currentScreen.availTop);
	const target = others.find((s) => s.isInternal) ?? others.find((s) => s.isPrimary) ?? others[0];
	if (!target) return;

	// 창 테두리까지 포함한 크기로 작업 영역 가운데에 놓는다. 왼쪽이나 위쪽 화면의 원점은 음수다.
	const width = Math.min(popup.outerWidth || WIDTH, target.availWidth);
	const height = Math.min(popup.outerHeight || HEIGHT, target.availHeight);
	if (width < popup.outerWidth || height < popup.outerHeight) {
		try {
			popup.resizeTo(width, height);
		} catch {
			// 창 크기를 고정한 환경에서도 이동은 시도한다.
		}
	}
	popup.moveTo(target.availLeft + Math.floor((target.availWidth - width) / 2), target.availTop + Math.floor((target.availHeight - height) / 2));
}

// 사본에서 노트를 저장하거나 배치를 바꾸면 쿼리가 바뀐다. 같은 발표자 문서를 다시 싣는 순간 다음 초안을 잃는다.
function samePresenter(popup: Popup, target: URL): boolean {
	try {
		const current = new URL(popup.location.href);
		return current.origin === target.origin && current.pathname === target.pathname && current.hash === target.hash;
	} catch {
		// 다른 출처로 옮겨 간 창이나 구운 파일의 주소는 읽을 수 없다.
		return false;
	}
}

/** P와 연단 단추를 누를 때만 화면을 조회한다. 편집기와 캡처 문서도 이 배선을 거친다. */
export function presenterPopup(win: PopupOpener) {
	let pending: Popup | null = null;
	const open = (url: string, name: string): 'opened' | 'blocked' => {
		if (pending && !pending.closed) return 'opened';
		const details = requestScreens(win);
		// file:은 주소를 읽을 수 없어 옮길 필요가 없으면 기존처럼 곧바로 연다.
		const direct = !details && url.startsWith('file:');
		const popup = win.open(direct ? url : '', name, FEATURES);
		if (popup === null || popup === undefined) return 'blocked';
		if (direct || !isPopup(popup)) return 'opened';

		const show = () => {
			if (!samePresenter(popup, new URL(url, win.location.href))) popup.location.replace(url);
			popup.focus();
		};
		if (!details) {
			show();
			return 'opened';
		}

		// 처음 여는 창에는 옮기기 전까지 노트를 싣지 않는다. 같은 이름으로 이미 연 창도 이번 발표 화면 기준으로 옮긴다.
		pending = popup;
		void details.then((screens) => {
			if (pending !== popup || popup.closed) return;
			pending = null;
			try {
				if (screens) place(popup, screens);
			} catch {
				// 브라우저가 이동을 막아도 원래처럼 발표자 보기를 연다.
			}
			show();
		});
		return 'opened';
	};
	return { open, cancel: () => { pending = null; } };
}
