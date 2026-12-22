/** 파일 편집용 작업 사본에서 매체를 준비하는 CLI와, 바이트·파일 목록을 대조하는 서버의 경계. */
import { ENCODING, type EncodingJson } from './derive.server.ts';
import { DerivedRole, InvalidDerived } from './derived.values.ts';
import { imageType, readRelationName, RELATION_TEXT } from './derived.wire.ts';
import { addMedia, deviceMeta, type AddMediaJson } from './ingest.server.ts';
import { InvalidMediaHash, MediaHash, MediaType } from './media-hash.values.ts';
import type { ReadCheckout } from './ports.ts';

type Prepared = {
	added: Extract<AddMediaJson, { ok: true }>['added'];
	files: { path: string; text: string }[];
};

/** 원본 경로는 같은 기기의 CLI 안에서만 사용한다. 작업 사본에는 임시 파일도 만들지 않는다. */
export async function prepareExperimentMedia(
	options: { contentDir: string; hubRoot: string; files: readonly string[]; encoding: EncodingJson },
	ports: { readCheckout: ReadCheckout; report(line: string): void }
): Promise<Prepared> {
	const files: Prepared['files'] = [];
	const result = await addMedia({ ...options, source: null }, {
		...ports, deferContent: (items) => files.push(...items)
	});
	if (!result.ok) throw new Error(result.message);
	return { added: result.added, files };
}

const invalid = () => new Error('기기에 넣은 매체와 메타 파일 또는 파생본의 관계가 일치하지 않습니다.');

/** 경로를 열지 않고 경로의 사실만 읽는다. 매체 바이트의 출처는 허가받은 기기의 공용 Git 폴더뿐이다. */
export async function verifyExperimentMedia(root: string, plan: Prepared, readCheckout: ReadCheckout): Promise<void> {
	const site = await readCheckout(root);
	if (!site?.branch || site.branch === 'main' || !plan.added.length) throw invalid();
	const meta = new Map<string, Awaited<ReturnType<typeof deviceMeta>>>();
	const relations = [];
	for (const { path, text } of plan.files) {
		const [media, folder, group, name, ...extra] = path.split('/');
		if (media !== 'media' || !group || !name || extra.length) throw invalid();
		if (folder === 'derived') {
			const derivative = readRelationName(name);
			if (derivative instanceof InvalidDerived || text !== RELATION_TEXT) throw invalid();
			relations.push({ original: group, derivative });
		} else {
			const hash = MediaHash.parse(name.slice(0, -5));
			if (folder !== 'meta' || hash instanceof InvalidMediaHash || group !== hash.head ||
				name !== hash.hex + '.json' || meta.has(hash.hex)) throw invalid();
			const measured = await deviceMeta(site.commonDir, hash);
			if (measured.text !== text) throw invalid();
			meta.set(hash.hex, measured);
		}
	}
	const originals = new Map<string, Set<string>>();
	for (const { ref, size, type } of plan.added) {
		const hash = ref.slice('media:'.length);
		const item = meta.get(hash);
		if (!item || ref !== 'media:' + hash || size !== item.size || type !== item.type.text) throw invalid();
		originals.set(hash, new Set());
	}
	const used = new Set(originals.keys());
	for (const { original, derivative: { role, version, hash } } of relations) {
		const roles = originals.get(original);
		const source = meta.get(original);
		const target = meta.get(hash.hex);
		if (!roles || !source || !target || roles.has(role.text)) throw invalid();
		const video = source.type.text.startsWith('video/');
		const expected = video ? videoType(role) : imageType(role);
		if (target.type !== expected || version.number < (video ? ENCODING.version : ENCODING.imageVersion)) throw invalid();
		roles.add(role.text);
		used.add(hash.hex);
	}
	for (const [hash, roles] of originals) {
		// 그림 후보는 해독·인코딩하지 못하면 건너뛸 수 있다. 영상은 두 역할 모두 필요하다.
		if (meta.get(hash)?.type.text.startsWith('video/') && roles.size !== 2) throw invalid();
	}
	if (used.size !== meta.size) throw invalid();
}

function videoType(role: DerivedRole) {
	if (role.equals(DerivedRole.PLAY)) return MediaType.MP4;
	return role.equals(DerivedRole.POSTER) ? MediaType.JPEG : null;
}
