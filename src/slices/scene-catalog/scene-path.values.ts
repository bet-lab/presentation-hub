// 장면 뿌리를 훑어 얻은 폴더와 파일의 이름·경로. 글자는 parse 로만 들어온다.
import { SceneId, type InvalidSceneId } from './scene-id.values.ts';

export class InvalidName {
	declare private readonly nominal: void;
}

export class InvalidPath {
	declare private readonly nominal: void;
}

// 이름 한 칸이다. 비었거나 경로 구분자가 끼면 이름이 아니다.
const isOneSegment = (raw: string): boolean => raw.length > 0 && !/[/\\]/.test(raw);

// 절대 경로만 받는다. 유닉스 `/…`, 윈도 `C:\…`·`\\…`.
const isAbsolutePath = (raw: string): boolean => /^(?:[A-Za-z]:)?[/\\]/.test(raw);

/** 장면 뿌리 안의 폴더 이름. 장면 id 의 원본이지만 장면이 아닌 폴더(.git, _draft)도 이 이름을 가진다. */
export class FolderName {
	declare private readonly nominal: void;
	private constructor(readonly value: string) {}

	static parse(raw: string): FolderName | InvalidName {
		return isOneSegment(raw) ? new FolderName(raw) : new InvalidName();
	}

	// 운영체제 파일, 편집기 임시 폴더, 장면이 함께 쓰는 폴더와 쓰다 만 폴더(_), 설치 폴더는 목록에서 뺀다.
	isIgnored(): boolean {
		return this.value.startsWith('.') || this.value.startsWith('_') || this.value === 'node_modules';
	}

	toSceneId(): SceneId | InvalidSceneId {
		return SceneId.parse(this.value);
	}
}

const SCENE_DEF = 'scene.ts';
const SVELTE_ENTRY = 'Scene.svelte';
const MODULE_ENTRY = 'mount.ts';
const PREVIEW = 'preview.json';

/** 장면 폴더 안의 파일 이름. 어느 이름이 무슨 역할인지는 여기서만 안다. */
export class FileName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: string): FileName | InvalidName {
		return isOneSegment(raw) ? new FileName(raw) : new InvalidName();
	}

	isSceneDef(): boolean {
		return this.text === SCENE_DEF;
	}

	isSvelteEntry(): boolean {
		return this.text === SVELTE_ENTRY;
	}

	isModuleEntry(): boolean {
		return this.text === MODULE_ENTRY;
	}

	isPreview(): boolean {
		return this.text === PREVIEW;
	}
}

/** 장면 폴더의 실제 경로(절대) */
export class FolderPath {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: string): FolderPath | InvalidPath {
		return isAbsolutePath(raw) ? new FolderPath(raw) : new InvalidPath();
	}

	file(name: FileName): FilePath {
		return FilePath.under(this, name);
	}
}

/** 장면 폴더 안 파일의 경로 */
export class FilePath {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static under(dir: FolderPath, name: FileName): FilePath {
		const sep = dir.text.includes('\\') && !dir.text.includes('/') ? '\\' : '/';
		const base = dir.text.endsWith('/') || dir.text.endsWith('\\') ? dir.text : dir.text + sep;
		return new FilePath(base + name.text);
	}
}
