import type { Config } from './config';
import type { DB } from './db/index';
import type { FireflyClient } from './firefly/client';

export interface AppContext {
  config: Config;
  db: DB;
  ff: FireflyClient;
  /** Clock, injectable for tests. */
  now: () => Date;
  /**
   * Demo environment (src/demo/server.ts only; deliberately not an environment variable): no login,
   * a fake Firefly, and actions that touch secrets or real banks are refused.
   */
  demo?: true;
}
