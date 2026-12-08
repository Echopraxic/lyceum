import { buildServer, buildWeb } from '../scripts/build.mjs';

/** The e2e tests run the built app, exactly as `npm start` does. */
export default async function globalSetup() {
  await buildServer();
  buildWeb();
}
