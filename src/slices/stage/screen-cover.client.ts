import type { LinkSnapshotJson } from './ports.ts';

// 발표 화면 가리기. 청중이 슬라이드 대신 발표자를 보게 화면 전체를 검은색이나 흰색으로 덮는다.
// 덮개는 무대 위에 얹기만 한다. 덱의 자리는 그대로이고, 걷으면 가리기 전에 보던 그림이 그 자리에 있다. 가린 동안 덱이 움직이지 않게
// 재생도 세워 둔다(hold). 화면의 단추는 덮개보다 위에 있어 가린 동안에도 쓸 수 있다.
// 모양은 플레이어 문서의 스타일(player.css)에 있다. 문서를 다시 불러오면 걷힌 채로 열린다.

export type CoverColor = NonNullable<LinkSnapshotJson['cover']>;

export type ScreenCover = {
	/** 가린 색. 가리지 않았으면 null 이다 */
	color(): CoverColor | null;
	/** 그 색으로 가린다. 이미 그 색이면 걷는다 */
	toggle(color: CoverColor): void;
	/** 가렸으면 걷고 true 다 */
	lift(): boolean;
	close(): void;
};

/** hold 는 재생을 세워 두거나 잇고, changed 는 가리거나 걷을 때마다 부른다 */
export function createScreenCover(root: HTMLElement, o: { hold(on: boolean): void; changed(): void }): ScreenCover {
	const sheet = root.ownerDocument.createElement('div');
	sheet.className = 'ph-cover';
	let shown: CoverColor | null = null;
	const set = (color: CoverColor | null): void => {
		shown = color;
		if (color === null) {
			sheet.remove();
		} else {
			sheet.dataset.color = color;
			root.append(sheet);
		}
		o.hold(color !== null);
		o.changed();
	};
	return {
		color: () => shown,
		toggle: (color) => set(shown === color ? null : color),
		lift: () => {
			if (shown === null) return false;
			set(null);
			return true;
		},
		close: () => {
			shown = null;
			sheet.remove();
		}
	};
}
