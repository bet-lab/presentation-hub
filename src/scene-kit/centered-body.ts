import type { Canvas } from './contract.ts';

/** 무대가 그리는 출처 줄의 줄 높이(stage 의 page-frame.client.ts) */
const SOURCE_LINE = 1.4;

/**
 * 장면의 맨 위 요소에 거는 스타일. 첫 자식(제목과 부제를 담은 요소)을 제목 자리에 놓고, 둘째 자식(그림 전체)을 본문 자리의 세로 가운데에
 * 놓는다. 본문 자리는 첫 자식의 아래 끝에서 출처 줄의 위 끝까지다. 제목이 두 줄이 되거나 캔버스와 테마가 바뀌면 브라우저가 다시 맞춘다.
 * 그림과 제목, 그림과 출처 줄 사이에는 적어도 테마의 제목 간격을 둔다. 그림이 그보다 크면 제목을 덮지 않고 아래로 넘친다.
 * 부르는 장면만 쓴다. 화면을 가득 쓰거나 일부러 치우치게 두는 장면은 부르지 않는다.
 * --centered-body 는 그림을 바꾸지 않는 표시다. 덱 검사(scene-check 의 body-balance.server.ts)가 이것을 보고 첫 자식의 아래 끝부터 잰다
 */
export const centeredBody = (canvas: Readonly<Canvas>): string => [
	'--centered-body: 1',
	'box-sizing: border-box',
	`width: ${canvas.width}px`,
	`height: ${canvas.height}px`,
	'display: grid',
	'grid-template-columns: minmax(0, 1fr)',
	'grid-template-rows: auto minmax(0, 1fr)',
	'row-gap: var(--layout-title-gap)',
	'align-items: safe center',
	'padding: var(--layout-title-top) var(--layout-margin-right)'
		+ ` calc(var(--layout-source-bottom) + ${SOURCE_LINE} * var(--layout-source-font-size) + var(--layout-title-gap))`
		+ ' var(--layout-margin-left)'
].join('; ');
