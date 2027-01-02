'use strict';
const { main } = require('./src/worker');
main().catch((error) => { console.error('Worker failed to start', error); process.exit(1); });
