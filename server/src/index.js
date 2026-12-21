import { config } from './config.js';
import { createApp } from './app.js';

async function main() {
  const instance = await createApp(config);
  const addr = await instance.start();
  const port = typeof addr === 'object' && addr ? addr.port : config.port;

  console.log(`\n🏏 Krikbuzz Live server running on http://localhost:${port}`);
  console.log(`   Instance : ${instance.pubsub.instanceId} (pubsub: ${instance.pubsub.mode})`);
  console.log(`   WS hub   : ws://localhost:${port}/ws?matchId=demo`);
  console.log(`   Simulator: ${config.simulatorEnabled ? `ON (${config.simulatorIntervalMs}ms interval)` : 'OFF'}`);
  console.log(`   AI mode  : ${config.ai.provider}\n`);

  const shutdown = async (signal) => {
    console.log(`\nReceived ${signal}, shutting down gracefully...`);
    await instance.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
