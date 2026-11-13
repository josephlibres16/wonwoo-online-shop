import 'dotenv/config';
import { getEnv } from './config/env.js';
import { app } from './app.js';

const env = getEnv(); // fails fast on missing or invalid variables

const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`API listening on 0.0.0.0:${env.PORT}`);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
