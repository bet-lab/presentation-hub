import { describe, expect, it } from 'vitest';
import { installHash, installInputs } from './content-package.server.ts';
import { ContentPackageFile } from './generation.values.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('설치 해시', () => {
	it('INSTALL_INPUTS 의 파일을 그 차례대로, 그 파일만 읽는다', async () => {
		const asked: string[] = [];
		const inputs = await installInputs(async (name) => {
			asked.push(name);
			return bytes(`${name} 의 내용`);
		});
		const listed = ContentPackageFile.INSTALL_INPUTS.map((file) => file.name);
		expect(asked).toEqual(listed);
		expect(inputs.map((input) => input.name)).toEqual(listed);
	});

	it('목록이 바뀌면 해시가 바뀐다. 파일을 더하거나, 차례를 바꾸거나, 한 파일의 바이트만 바꿔도 다르다', () => {
		const manifest = { name: 'package.json', bytes: bytes('{ "name": "x" }') };
		const lock = { name: 'pnpm-lock.yaml', bytes: bytes("lockfileVersion: '9.0'") };
		const base = installHash([manifest, lock]);
		expect(installHash([{ ...manifest }, { ...lock }])).toBe(base);
		expect(installHash([manifest, lock, { name: 'pnpm-workspace.yaml', bytes: bytes('packages: []') }])).not.toBe(base);
		expect(installHash([lock, manifest])).not.toBe(base);
		expect(installHash([manifest, { ...lock, bytes: bytes("lockfileVersion: '9.1'") }])).not.toBe(base);
		// 없는 파일과 빈 파일은 다르다
		expect(installHash([manifest, { ...lock, bytes: null }])).not.toBe(installHash([manifest, { ...lock, bytes: bytes('') }]));
		// 파일의 경계가 옮겨 가도 다르다
		const a = installHash([
			{ name: 'a', bytes: bytes('xy') },
			{ name: 'b', bytes: bytes('z') }
		]);
		const b = installHash([
			{ name: 'a', bytes: bytes('x') },
			{ name: 'b', bytes: bytes('yz') }
		]);
		expect(a).not.toBe(b);
	});
});
