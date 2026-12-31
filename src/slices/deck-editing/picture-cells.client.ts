/** 장면이 선언한 매체 칸과, 그 칸이 구도와 함께 묶여 있으면 그 묶음을 찾는다. */
import type { EditorView } from './editor.client.ts';
import type { JsonObject, JsonValue } from './format.wire.ts';
import { mediaKind, type FieldPath } from './inspector.client.ts';
import type { MediaKind } from './media-kinds.client.ts';
import { pointerOf } from './overlay.values.ts';
import { cropItem, type CropItem } from './picture-crop.client.ts';
import type { FieldJson } from './ports.ts';
import { isJsonObject } from './props.values.ts';

/** crop 은 그 칸이 구도와 함께 묶여 있을 때의 묶음이다 */
type Cell = { path: FieldPath; kind: MediaKind; crop: CropItem | null };

/** 장면이 선언한 매체 칸 가운데 속성에 보이는 것 */
function mediaCells(field: FieldJson, value: JsonValue | undefined, path: FieldPath, name: string, crop: CropItem | null, branch?: string): Cell[] {
	if (field.kind === 'list' && Array.isArray(value)) {
		return value.flatMap((item, index) => mediaCells(field.item, item, [...path, index], name, null, branch));
	}
	if (field.kind === 'variant' && isJsonObject(value)) {
		const tag = String(value[field.tag]);
		return groupCells(field.cases[tag] ?? {}, value, path, tag);
	}
	return field.kind === 'media' && typeof value === 'string' ? [{ path, kind: mediaKind(field.label, name, branch), crop }] : [];
}

function groupCells(fields: Record<string, FieldJson>, item: JsonObject, path: FieldPath, branch?: string): Cell[] {
	const crop = cropItem(fields, item, path);
	return Object.entries(fields).flatMap(([key, field]) => mediaCells(field, item[key], [...path, key], key, crop, branch));
}

export function cellsOf({ segment, generation }: Pick<EditorView, 'segment' | 'generation'>): Cell[] {
	const scene = generation.sceneMetas.scenes.find(({ id, version }) => id === segment?.scene && version === segment.sceneVersion);
	return segment ? groupCells(scene?.fields ?? {}, segment.props, []) : [];
}

/** 그 그림 칸이 구도와 함께 묶여 있으면 그 묶음 */
export const cropAt = (view: Pick<EditorView, 'segment' | 'generation'>, at: string): CropItem | null =>
	cellsOf(view).find(({ path }) => pointerOf(path) === at)?.crop ?? null;
