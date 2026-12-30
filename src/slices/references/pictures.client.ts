/** 목록과 크게 보기가 같은 장면 URL과 수집 매체를 쓴다. */
import type { LibraryItemJson } from './item.wire.ts';
import { sceneOf } from './scene-sources.wire.ts';

/** 그림은 작업 공간별 세대, 수집 매체는 내용 해시로 식별한다. */
export type SceneSource = { prefix: string; id: string | null; scenes: string[]; revision: number };

/** 화면과 검증된 항목의 매체 경계 사이에서만 접두사를 뺀다. */
export function mediaUrl(ref: string): string;
export function mediaUrl(ref?: string): string | undefined;
export function mediaUrl(ref?: string) {
	return ref ? '/media/' + ref.slice('media:'.length) : undefined;
}

/** 쪽 번호는 1부터 센다. 유효한 쪽을 선택하지 않았으면 첫 쪽이다. */
export function pageNumber(item: LibraryItemJson, piece?: string, sheet?: string | null) {
	const raw = piece?.startsWith('page-') ? piece.slice(5) : sheet;
	const number = raw && /^[1-9]\d*$/.test(raw) ? Number(raw) : 0;
	return item.kind === 'deck' && item.detail?.pages[number - 1] ? number : 1;
}

/** 동영상 바이트나 PDF를 정지 그림 주소로 사용하지 않는다. */
export function capture(item: LibraryItemJson, piece?: string) {
	switch (item.kind) {
		case 'deck': return mediaUrl(item.detail?.pages[pageNumber(item, piece) - 1].image);
		case 'site':
		case 'effect': return mediaUrl(item.detail?.captures?.[0]);
		case 'taste': return mediaUrl(item.media[0]);
		case 'asset': return item.detail?.kind === 'image' || item.detail?.kind === 'svg' ? mediaUrl(item.detail.value) : undefined;
	}
}

/** 격자에 놓을 만큼 볼 것이 있는지. 색과 글꼴, 캔버스, 영상은 그림 파일이 없어도 볼 수 있다. 장면은 빌드가 끝나야 확인되므로 출처로 정해 자리가 뒤늦게 바뀌지 않게 한다. */
export function pictured(item: LibraryItemJson) {
	return !!capture(item) || !!recording(item) || (item.kind === 'asset' || item.kind === 'taste') && !!item.detail ||
		sceneOf(item.collected.how) !== null;
}

/** 그림이 없는 이유. 불러오기에 실패한 것과 구별한다. */
export function missingPicture(item: LibraryItemJson) {
	switch (item.kind) {
		case 'deck': return '아직 쪽 그림을 뽑지 않은 발표 자료입니다.';
		case 'site': return '아직 화면을 캡처하지 않은 사이트입니다.';
		case 'effect': return '아직 캡처나 영상을 모으지 않은 효과입니다.';
		case 'taste': return '아직 캔버스를 만들지 않은 취향 항목입니다.';
		case 'asset': return '아직 값을 저장하지 않은 애셋입니다.';
	}
}

/** 자리 그림에 적을 출처. 주소가 있으면 그 호스트이고, 없으면 모은 방법이다. */
export function origin(item: LibraryItemJson) {
	return item.url ? new URL(item.url).hostname.replace(/^www\./, '') : item.collected.how;
}

/** 기존 장면과 정확히 맞는 수집 출처만 허용한다. 입력이 그대로라면 URL도 같다. */
export function sceneImage(item: LibraryItemJson, source: SceneSource) {
	const scene = source.scenes.find((id) => id === sceneOf(item.collected.how));
	if (!scene || !source.id) return;
	return `${source.prefix}/scenes/${encodeURIComponent(scene)}/thumbnail?generation=${encodeURIComponent(source.id)}&revision=${source.revision}${source.prefix ? '&watch=existing' : ''}`;
}

/** 활성 항목에서만 동영상을 요청한다. */
export function recording(item: LibraryItemJson) {
	if (item.kind === 'effect' || item.kind === 'site') return mediaUrl(item.detail?.recording);
	if (item.kind === 'asset' && item.detail?.kind === 'video') return mediaUrl(item.detail.value);
}

/** 덱의 쪽 이름만 읽기 좋게 바꾸며 캔버스의 조각 이름은 그대로 보존한다. */
export function tilePiece(item: LibraryItemJson, piece: string) {
	return item.kind === 'deck' && piece.startsWith('page-') ? piece.slice(5) + '쪽' : piece;
}

/** 참고 자료를 고르는 창에는 그림의 실제 주소와 그 자료 안의 자리만 넘긴다. */
export type RequestStill = { src: string; label: string; basis: { picture: string; canvas: { w: number; h: number } } };

/** 크기가 달라져도 같은 위치를 읽도록 원본 너비와 높이에 대한 비율로 표시한다. */
export function requestStill(src: string | undefined, label: string, at = ''): RequestStill | undefined {
	return src ? { src, label, basis: { picture: at + src, canvas: { w: 1, h: 1 } } } : undefined;
}
