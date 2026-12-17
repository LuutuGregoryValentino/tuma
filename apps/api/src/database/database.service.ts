import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import { getApiEnv } from '../common/env';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool = new Pool({ connectionString: getApiEnv().DATABASE_URL });

  async check() {
    await this.pool.query('SELECT 1');
  }

  async findUserByAuthId(authUserId: string) {
    const result = await this.pool.query<{ id: string; authUserId: string; role: 'user' | 'admin' }>(
      `SELECT id, auth_user_id AS "authUserId", role
       FROM users WHERE auth_user_id = $1`,
      [authUserId],
    );
    return result.rows[0] ?? null;
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
