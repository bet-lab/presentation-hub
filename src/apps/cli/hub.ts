#!/usr/bin/env node
import { hubMain } from '../../slices/content-landing/index.server.ts';

process.exitCode = await hubMain(process.argv.slice(2), process.env, process.cwd());
