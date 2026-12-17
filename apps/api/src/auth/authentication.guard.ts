import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { getApiEnv } from '../common/env';
import { DatabaseService } from '../database/database.service';
import { AuthenticatedRequest } from './authenticated-user';
import { verifyInternalAssertion } from './assertion';

@Injectable()
export class AuthenticationGuard implements CanActivate {
  constructor(private readonly database: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();

    const env = getApiEnv();
    let authUserId: string;
    try {
      ({ authUserId } = await verifyInternalAssertion(
        authorization.slice('Bearer '.length),
        Buffer.from(env.INTERNAL_ASSERTION_PUBLIC_KEY, 'base64').toString('utf8'),
        env.INTERNAL_ASSERTION_ISSUER,
        env.INTERNAL_ASSERTION_AUDIENCE,
      ));
    } catch {
      throw new UnauthorizedException();
    }

    const user = await this.database.findUserByAuthId(authUserId);
    if (!user) throw new UnauthorizedException();
    request.user = user;
    return true;
  }
}
