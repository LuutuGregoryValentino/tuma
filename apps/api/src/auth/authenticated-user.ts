export type AuthenticatedUser = {
  id: string;
  authUserId: string;
  role: 'user' | 'admin';
};

import { IncomingMessage } from 'node:http';

export type AuthenticatedRequest = IncomingMessage & { user: AuthenticatedUser };
