#!/usr/bin/env node
'use strict';

// Run the relay on its own (on your server): node src/cli.js
//   PORT (default 7171), HOST (default 0.0.0.0), DATA_DIR (default ./data),
//   OPEN_USE_OWNER_KEY (optional; otherwise one is generated and printed once).

const path = require('path');
const { createRelay } = require('./relay');

const port = Number(process.env.PORT || 7171);
const host = process.env.HOST || '0.0.0.0';
const dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data');

const relay = createRelay({ dataDir });
relay.listen(port, host).then(() => {
  console.log(`Open Use relay listening on http://${host}:${port}`);
  console.log(`  MCP endpoint:  /mcp`);
  if (relay.newOwnerKey) {
    console.log('\n  Owner key (shown once — paste it into the Open Use app under Settings → Server):');
    console.log(`  ${relay.newOwnerKey}\n`);
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => relay.close().then(() => process.exit(0)));
