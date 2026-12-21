/** 허브의 빌드에서 수집 명령을 실행한다. 작업 사본 식별과 쓰기는 같은 기기의 허브에 맡긴다. */
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { collectReferences, resumeCollection } from '../../slices/content-landing/index.server.ts';
import { ENCODING, prepareReferenceMedia, readReferenceDocument } from '../../slices/media/index.server.ts';
import { referenceMain } from '../../slices/references/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import { readLibrary } from '../library.server.ts';

const hubRoot = hubRootFrom(fileURLToPath(import.meta.url));
process.exitCode = await referenceMain(process.argv.slice(2), process.env, process.cwd(), {
	collect: collectReferences,
	resume: resumeCollection,
	library: readLibrary,
	prepare: (contentDir, inputs) => prepareReferenceMedia(
		{ contentDir, hubRoot, inputs, encoding: ENCODING }, { readCheckout, report: console.error }
	),
	document: (root, ref) => readReferenceDocument(root, ref, readCheckout)
});
