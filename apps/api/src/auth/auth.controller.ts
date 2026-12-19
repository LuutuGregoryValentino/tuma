import { Controller, createParamDecorator, ExecutionContext, Get, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from './authentication.guard';
import { AuthenticatedRequest } from './authenticated-user';

export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<AuthenticatedRequest>().user,
);

@Controller('auth')
export class AuthController {
  @Get('me')
  @UseGuards(AuthenticationGuard)
  me(@CurrentUser() user: AuthenticatedRequest['user']) {
    return { id: user.id, role: user.role };
  }
}
