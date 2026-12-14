import { afterEach, describe, expect, it } from 'vitest';
import { Boot, BootRejected, CaptureMode, EmbedMode, PresentMode } from './boot.model.ts';
import { readBoot } from './boot.wire.ts';
import { documentBoot } from './player.client.ts';

// 플레이어 문서의 부트 값(<script type="application/json" id="ph-boot">). 8a 에서 넣는 것은 시험뿐이다.

const bootOf = (read: Boot | BootRejected): Boot => {
	if (!(read instanceof Boot)) throw new Error(`부트 값을 읽지 못했다: ${read.fields.map((f) => f.text).join(', ')}`);
	return read;
};

const fieldsOf = (read: Boot | BootRejected): string[] => {
	if (!(read instanceof BootRejected)) throw new Error('거절이 아니다');
	return read.fields.map((f) => f.text).sort();
};

describe('readBoot', () => {
	it('부트 값이 없으면 embed 와 글꼴 한도 15초다', () => {
		const boot = bootOf(readBoot(null));
		expect(boot.mode).toBeInstanceOf(EmbedMode);
		expect(boot.fontTimeout.ms).toBe(15_000);
	});

	it('맞는 값은 모드를 경우별로 읽고, 글꼴 한도는 적힌 값이거나 15초다', () => {
		const embed = bootOf(readBoot('{"mode":"embed","fontTimeoutMs":250}'));
		expect(embed.mode).toBeInstanceOf(EmbedMode);
		expect(embed.fontTimeout.ms).toBe(250);
		const present = bootOf(readBoot('{"mode":"present"}'));
		expect(present.mode).toBeInstanceOf(PresentMode);
		expect(present.fontTimeout.ms).toBe(15_000);
		const capture = bootOf(readBoot(' {"mode":"capture","fontTimeoutMs":0} '));
		expect(capture.mode).toBeInstanceOf(CaptureMode);
		expect(capture.fontTimeout.ms).toBe(0);
	});

	it('틀린 값은 틀린 칸을 모두 담아 거절한다', () => {
		expect(fieldsOf(readBoot('{"mode":"embed"'))).toEqual(['json']);
		expect(fieldsOf(readBoot(''))).toEqual(['json']);
		expect(fieldsOf(readBoot('"embed"'))).toEqual(['boot']);
		expect(fieldsOf(readBoot('[]'))).toEqual(['boot']);
		expect(fieldsOf(readBoot('{}'))).toEqual(['mode']);
		expect(fieldsOf(readBoot('{"mode":"edit","fontTimeoutMs":-1}'))).toEqual(['fontTimeoutMs', 'mode']);
		for (const ms of ['"15000"', '1.5', 'null', '1e400']) {
			expect(fieldsOf(readBoot(`{"mode":"embed","fontTimeoutMs":${ms}}`)), ms).toEqual(['fontTimeoutMs']);
		}
		// 모르는 열쇠는 만든 쪽(허브 서버)과 판이 어긋난 것이다. 잘못 적은 이름이 기본값으로 숨지 않게 거절한다
		expect(fieldsOf(readBoot('{"mode":"embed","fontTimeout":250}'))).toEqual(['fontTimeout']);
	});
});

describe('documentBoot', () => {
	afterEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	const putBoot = (text: string, type = 'application/json'): void => {
		const script = document.createElement('script');
		script.type = type;
		script.id = 'ph-boot';
		script.textContent = text;
		document.head.append(script);
	};

	it('문서에 부트 값이 없으면 기본값이다', () => {
		const boot = documentBoot(document);
		expect(boot.mode).toBeInstanceOf(EmbedMode);
		expect(boot.fontTimeout.ms).toBe(15_000);
	});

	it('문서의 #ph-boot 를 읽는다', () => {
		putBoot('{"mode":"capture","fontTimeoutMs":40}');
		const boot = documentBoot(document);
		expect(boot.mode).toBeInstanceOf(CaptureMode);
		expect(boot.fontTimeout.ms).toBe(40);
	});

	it('틀린 부트 값이면 틀린 칸을 적어 던진다. 플레이어는 시작하지 않는다', () => {
		putBoot('{"mode":"embed","fontTimeoutMs":"soon"}');
		expect(() => documentBoot(document)).toThrow('부트 값(#ph-boot)의 칸이 맞지 않다: fontTimeoutMs');
	});
});
