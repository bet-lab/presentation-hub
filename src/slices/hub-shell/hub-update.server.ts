import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readHubUpdate, type HubUpdateJson } from './hub-update.wire.ts';

/** 스스로 업데이트하지 않는 허브에는 파일이 없다. 읽지 못하거나 꼴이 다르면 모르는 것으로 둔다. 이 파일로 결정하는 것은 안내뿐이다. */
async function lastUpdate(dataDir: string): Promise<HubUpdateJson | null> {
	try {
		return readHubUpdate(JSON.parse(await readFile(join(dataDir, 'update.json'), 'utf8')));
	} catch {
		return null;
	}
}

/** 이 기기의 업데이트 명령이 마지막으로 남긴 결과. 허브 정보와 머리줄이 읽는다. */
export const hubUpdate = async (dataDir: string): Promise<Response> =>
	Response.json(await lastUpdate(dataDir), { headers: { 'cache-control': 'no-store' } });
