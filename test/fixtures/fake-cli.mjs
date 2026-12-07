#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
if (process.env.CMA_FIXTURE_CAPTURE) fs.appendFileSync(process.env.CMA_FIXTURE_CAPTURE, JSON.stringify(args) + '\n');
if (args.length === 1 && args[0] === '--help') console.log('Fixture CLI: --remote ADDR');
else if (JSON.stringify(args) === '["app-server","daemon","version"]') console.log(JSON.stringify({
  status: process.env.CMA_FIXTURE_STATUS_FILE ? fs.readFileSync(process.env.CMA_FIXTURE_STATUS_FILE, 'utf8') : process.env.CMA_FIXTURE_STATUS || 'running', socketPath: process.env.CMA_FIXTURE_SOCKET,
  appServerVersion: 'fixture/1', cliVersion: 'fixture/1',
}));
else if (JSON.stringify(args) === '["app-server","daemon","start"]' && process.env.CMA_FIXTURE_STATUS_FILE) fs.writeFileSync(process.env.CMA_FIXTURE_STATUS_FILE, 'running');
else process.exitCode = Number(process.env.CMA_FIXTURE_EXIT || 91);
