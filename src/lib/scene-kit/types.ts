// 장면과 셸이 함께 쓰는 공용 타입과 규칙.
export type Canvas = { w: 1280; h: 720 | 800 };
export type Phase = 'entering' | 'active' | 'leaving' | 'idle';
export type Mode = 'present' | 'edit' | 'capture';
// media:<sha256, 소문자 16진수 64자>
export type MediaRef = `media:${string}`;

export const SCENE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
export const MEDIA_REF = /^media:[0-9a-f]{64}$/;

export type SceneComponentProps = {
	progress: number;
	time: number;
	props: Record<string, unknown>;
	phase: Phase;
	mode: Mode;
	seed: number;
	canvas: Canvas;
	move: number;
	ready: (move: number) => void;
	fail: (move: number, reason: string) => void;
};
