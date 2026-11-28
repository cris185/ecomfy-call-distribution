import { execSync } from 'node:child_process';
import { TEST_DATABASE_URL } from './database';

/** Applies the same migrations production uses to the isolated test database. */
export default function setup(): void {
  execSync('prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
