import {
	EmbedDataUrl,
	EmbedInHtml,
	FolderMode,
	InlineMode,
	MediaPlan,
	PlacedMedia,
	PlannedMedia,
	ReadsPixels,
	SideFile,
	UrlOnly,
	type BakeMode,
	type EmbedForm,
	type MediaAccess,
	type MediaUse,
	type Placement,
	type PlannedPlacement
} from './bake.model.ts';
import { MediaHashTable, OtherFamily, VideoFamily, type MediaFamily } from './bake.values.ts';

/**
 * 매체마다 넣는 법을 정한다. 같은 해시는 처음 나온 차례로 한 번만 두고, 한 곳에서라도 픽셀을 읽으면 픽셀을 읽는 매체다.
 * 형식은 아직 모르므로 HTML 안에 넣을지 옆 파일로 둘지만 정하고, 넣는 꼴은 매체를 읽은 뒤 placeMedia 가 정한다.
 */
export function planMedia(refs: readonly MediaUse[], mode: BakeMode, video: EmbedForm): MediaPlan {
	const access = new MediaHashTable<MediaAccess>();
	for (const use of refs) {
		const before = access.get(use.hash);
		access.set(use.hash, before instanceof ReadsPixels ? before : use.access);
	}
	return new MediaPlan(access.entries().map(([hash, how]) => new PlannedMedia(hash, plannedPlacement(mode, how, video))));
}

/** inline 은 모두 HTML 안에 넣는다. folder 는 픽셀을 읽는 매체만 넣고 나머지는 옆 파일로 둔다 */
function plannedPlacement(mode: BakeMode, access: MediaAccess, video: EmbedForm): PlannedPlacement {
	if (mode instanceof InlineMode) return new EmbedInHtml(video);
	if (mode instanceof FolderMode) return folderPlacement(access, video);
	const never: never = mode;
	return never;
}

/** file:// 로 연 문서에서 옆 파일은 주소로만 쓸 수 있고 픽셀은 읽지 못한다 */
function folderPlacement(access: MediaAccess, video: EmbedForm): PlannedPlacement {
	if (access instanceof ReadsPixels) return new EmbedInHtml(video);
	if (access instanceof UrlOnly) return new SideFile();
	const never: never = access;
	return never;
}

/** 읽은 형식으로 넣는 꼴을 정한다. inlineVideo 는 영상에만 쓰고, 영상이 아닌 매체는 HTML 안에 늘 data URL 로 넣는다 */
export function placeMedia(planned: PlannedMedia, family: MediaFamily): PlacedMedia {
	return new PlacedMedia(planned.hash, placement(planned.placement, family));
}

function placement(planned: PlannedPlacement, family: MediaFamily): Placement {
	if (planned instanceof SideFile) return planned;
	if (planned instanceof EmbedInHtml) return embedForm(planned.video, family);
	const never: never = planned;
	return never;
}

function embedForm(video: EmbedForm, family: MediaFamily): EmbedForm {
	if (family instanceof VideoFamily) return video;
	if (family instanceof OtherFamily) return new EmbedDataUrl();
	const never: never = family;
	return never;
}
