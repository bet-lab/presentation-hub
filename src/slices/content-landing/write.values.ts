/** 파일과 Git이 낸 글에서 모호한 경로와 줄인 객체 이름을 걸러 낸다. */

/**
 * 글자마다 풀어 보지 않아도 되는 이름이다. 영문자나 숫자로 시작하는 마디에는 점으로 시작하는 관리 폴더도, 보이지 않는 글자도 들 수 없다.
 * 대조 한 번이 이름 수천 개를 보고, 거의 모두 이 꼴이다.
 */
const PLAIN = /^[a-z0-9][\w.-]*(?:\/[a-z0-9][\w.-]*)*$/i;

/** 경로를 결합하기 전에 검사한다. Git과 허브가 관리하는 디렉터리에는 쓸 수 없다. */
export class WritePath {
	declare private readonly nominal: void;
	readonly text: string;

	/** parse가 검사한 원래 이름이다. 경로를 정리해서 다른 파일로 고치지 않는다. */
	private constructor(text: string) {
		this.text = text;
	}

	/** Git 이름은 / 구분의 상대 경로다. 탭·개행·공백은 NUL 목록으로 그대로 운반한다. */
	static parse(raw: unknown): WritePath | null {
		if (typeof raw === 'string' && PLAIN.test(raw) && !/node_modules/i.test(raw)) return new WritePath(raw);
		if (typeof raw !== 'string' || !raw.isWellFormed() || /^[a-z]:/i.test(raw) ||
			raw.includes('\\') || raw.includes('\0')) return null;
		for (const part of raw.split('/')) {
			const folded = part.normalize('NFC').replace(/\p{Cf}/gu, '').toLowerCase();
			if (!folded || folded === '.' || folded === '..' || /^(?:\.git|git~1|\.hub|node_modules)[ .]*$/.test(folded)) return null;
		}
		return new WritePath(raw);
	}
}

/** 저장소의 객체 형식에 맞는 전체 Git 객체 이름. ref·축약형·리비전 식은 받지 않는다. */
export class ObjectName {
	declare private readonly nominal: void;
	readonly text: string;

	/** parse에서 판과 글자 수를 확인했다. */
	private constructor(text: string) {
		this.text = text;
	}

	/** 알 수 없는 판에는 쓰기를 열지 않는다. */
	static parse(raw: unknown, format: string): ObjectName | null {
		const length = format === 'sha1' ? 40 : format === 'sha256' ? 64 : 0;
		return typeof raw === 'string' && raw.length === length && /^[0-9a-f]+$/.test(raw) && !/^0+$/.test(raw)
			? new ObjectName(raw) : null;
	}
}
