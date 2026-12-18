#!/usr/bin/env node
// 그림·영상을 들이는 명령의 진입점. 빌드하면 build/media-add.js 가 되고, 내용 폴더의 .hub/media-add 와 허브의 pnpm media:add 가
// 그것을 가리킨다. 허브는 이 파일의 링크를 푼 자리에서 찾는다. 내용 폴더가 git 워크트리인지는 workspaces 가 읽는다.
import { mediaAddMain } from '../../slices/media/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

process.exitCode = await mediaAddMain(process.argv.slice(2), process.env, process.cwd(), import.meta.url, { readCheckout });
