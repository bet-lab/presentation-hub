import { isJsonValue } from './deck-plan.wire.ts';
import { InvalidValue, SceneVersion } from './scene-input.values.ts';
import { errorMessage } from './message.wire.ts';
import type { JsonValue, SegmentPlanJson } from './ports.ts';
import { compareSceneVersions } from './scene-version.decide.ts';
import { NewerVersion, OlderVersion, SameVersion } from './segment.model.ts';

// 편 덱의 구간 하나를 장면 모듈의 판으로 옮긴다. 덱은 구간을 만든 장면 판(sceneVersion)을 적고, 장면은 지금 판(version)과 앞 판의
// props 를 옮기는 함수(migrate)를 선언한다. 옮긴 결과는 무대가 그 구간의 장면 입력에 쓰고, 덱을 쓰는 쪽은 replaceSegmentProps 로
// 파일에 쓸 수 있다. 받은 덱의 값은 고치지 않는다(저자의 migrate 에는 복사본을 넘긴다).

/** 옮긴 props 와 그 props 가 맞는 장면 판 */
export type MigratedJson = { props: JsonValue; sceneVersion: number };
/** 옮기지 못했다. 화면에 적을 까닭이다 */
export type MigrateErrorJson = { error: string };

type JsonObject = { [key: string]: JsonValue };
type Migrate = (props: JsonObject, from: number) => unknown;

const isRecord = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);
const isJsonObject = (raw: unknown): raw is JsonObject => isJsonValue(raw) && isRecord(raw);
const isMigrate = (raw: unknown): raw is Migrate => typeof raw === 'function';

/**
 * 구간의 props 를 장면의 판으로 옮긴다. module 은 장면 청크의 scene(defineScene 의 결과)만 본다.
 * - 판이 같으면 받은 props 와 판을 그대로 돌려준다.
 * - 구간의 판이 낮으면 장면의 migrate(props 의 복사본, 구간의 판)를 불러 옮긴 props 와 장면의 판을 돌려준다.
 * - 구간의 판이 높거나, migrate 가 없거나 던지거나 JSON 객체가 아닌 것을 돌려주면, 장면 정의나 판을 읽지 못하면 그 까닭으로 error 다.
 */
export function migrateSegment(module: { readonly scene: unknown }, segment: SegmentPlanJson): MigratedJson | MigrateErrorJson {
	const scene = module.scene;
	if (!isRecord(scene)) return { error: '장면 정의(scene)를 읽지 못했다' };
	const current = SceneVersion.parse(scene.version);
	if (current instanceof InvalidValue) return { error: `장면의 판(version)이 1 이상의 정수가 아니다: ${String(scene.version)}` };
	const found = SceneVersion.parse(segment.sceneVersion);
	if (found instanceof InvalidValue) return { error: `구간의 sceneVersion(${segment.sceneVersion})이 1 이상의 정수가 아니다` };
	const order = compareSceneVersions(found, current);
	if (order instanceof SameVersion) return { props: segment.props, sceneVersion: segment.sceneVersion };
	if (order instanceof NewerVersion) {
		return { error: `[scene-version-newer] 구간을 만든 장면 판(${found.value})이 지금 장면의 판(${current.value})보다 새것이다` };
	}
	if (!(order instanceof OlderVersion)) {
		const unreachable: never = order;
		return unreachable;
	}
	const migrate = scene.migrate;
	if (!isMigrate(migrate)) {
		return { error: `장면의 판(${current.value})이 구간을 만든 판(${found.value})보다 새로운데 옮기는 함수(migrate)가 없다` };
	}
	// 저자 코드가 인자를 고쳐도 받은 덱의 값이 바뀌지 않게 복사본을 넘긴다
	const copy = structuredClone(segment.props);
	if (!isJsonObject(copy)) return { error: '구간의 props 가 JSON 객체가 아니라 옮길 수 없다' };
	let moved: unknown;
	try {
		moved = migrate.call(scene, copy, found.value);
	} catch (error) {
		return { error: `옮기는 함수(migrate)가 던졌다: ${errorMessage(error)}` };
	}
	if (!isJsonObject(moved)) return { error: '옮기는 함수(migrate)가 JSON 객체를 돌려주지 않았다' };
	return { props: moved, sceneVersion: current.value };
}
