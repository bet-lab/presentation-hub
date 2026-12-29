/** 부모가 보낸 물음을 무대가 읽고, 무대가 답한 그림의 표식과 자료를 부모가 그대로 얻어야 한다. */
import { expect, it } from 'vitest';
import { objectQuery, pictureQuery, readObjectReply } from '../../src/slices/requests/object.wire.ts';
import { objectReply, pictureReply, readObjectQuery, readPictureQuery, type FoundObject } from '../../src/slices/stage/object.wire.ts';

const at = { x: 12.5, y: 76 };
const canvas = { w: 1280, h: 800 };
const found: FoundObject = {
	name: '글', named: false, from: '/title', id: null, code: null, data: { text: '제목' }, rect: { ...at, w: 115, h: 30 }
};

it('편집기 정지 화면은 세대·문서·구간·순번이 왕복하며, 빠진 칸이 하나라도 있으면 답을 받지 않는다', () => {
	const picture = { generation: '3'.repeat(16), document: 'a'.repeat(32), segment: 'title', seq: 7 };
	const query = readObjectQuery(objectQuery(picture, 2, at));
	if (!query) throw new Error('편집기 물음을 읽지 못했다.');
	const answer = objectReply(query, found);
	expect(readObjectReply(answer)).toMatchObject({ ...picture, serial: 2, object: { data: found.data, rect: found.rect } });
	for (const field of [...Object.keys(picture), 'serial', 'object']) expect(readObjectReply({ ...answer, [field]: undefined })).toBeNull();
	expect(readPictureQuery(query)).toBeNull();
});

it('장면과 테마의 캡처에서 정지 자리 0과 진행도 0을 보존하고 물체가 없는 곳도 답한다', () => {
	const scene = { scene: 'title', progress: 0 };
	for (const picture of [scene, { stop: 0 }, { stop: 3, ...scene }]) {
		const query = pictureQuery(picture, 17, at, canvas);
		expect(readPictureQuery(query)).toEqual(query);
		expect(readObjectQuery(query)).toBeNull();
		for (const object of [null, found]) {
			const answer = pictureReply(17, 'stop' in picture ? picture.stop : null, scene.scene, scene.progress, object);
			expect(readObjectReply(answer)).toMatchObject({ ...picture, ...scene, serial: 17, object: object && { name: '글', rect: found.rect } });
		}
	}
});

it('그림을 구분할 수 없거나 유한한 캔버스 안의 점이 아니면 물음을 받지 않는다', () => {
	const query = pictureQuery({ scene: 'title', progress: 0.5 }, 7, at, canvas);
	for (const patch of [
		{ scene: '' }, { scene: undefined }, { progress: undefined }, { progress: -0.01 }, { progress: 1.1 },
		{ x: -1 }, { x: Infinity }, { x: NaN }, { y: 801 }, { w: 0 }, { serial: 0 }, { serial: 1.5 }, { stop: -1 }, { title: '추가' }
	]) expect(readPictureQuery({ ...query, ...patch })).toBeNull();
});

it('편집기의 겹친 후보와 장면의 터치 후보는 같은 자료와 차례를 유지하고 한 물체 답에는 목록이 없다', () => {
	const picture = { generation: '3'.repeat(16), document: 'a'.repeat(32), segment: 'title', seq: 7 };
	const editor = { ...objectQuery(picture, 2, at), choice: 'point' };
	const scene = { ...pictureQuery({ scene: 'title', progress: 0 }, 3, at, canvas), choice: 'touch' };
	const query = readObjectQuery(editor);
	if (!query) throw new Error('편집기 물음을 읽지 못했다.');
	expect(query).toEqual(editor);
	expect(readPictureQuery(scene)).toEqual(scene);
	expect(readObjectQuery({ ...editor, choice: 'unknown' })).toBeNull();
	expect(readPictureQuery({ ...scene, choice: 'unknown' })).toBeNull();
	const candidates = [found, { ...found, name: '표 셀', data: { text: '제목', 행: '겨울', 열: '작년' } }];
	for (const reply of [objectReply(query, found, candidates), pictureReply(3, null, 'title', 0, found, candidates)]) {
		expect(readObjectReply(reply)?.candidates).toMatchObject(candidates.map(({ data, name }) => ({ data, name })));
		expect(readObjectReply({ ...reply, candidates: [found, null] })).toBeNull();
	}
	expect(objectReply(query, found, [found])).not.toHaveProperty('candidates');
	expect(pictureReply(3, null, 'title', 0, found, [found])).not.toHaveProperty('candidates');
});
