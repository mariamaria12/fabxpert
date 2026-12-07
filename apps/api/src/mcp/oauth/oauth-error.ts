import { HttpException, HttpStatus } from '@nestjs/common';

/** An error in the shape OAuth clients read: `{ error, error_description }`. */
export class OauthError extends HttpException {
  constructor(error: string, description: string, status = HttpStatus.BAD_REQUEST) {
    super({ error, error_description: description }, status);
  }
}

/** Deliberately one message for every reason a code or refresh token is refused. */
export function invalidGrant(): OauthError {
  return new OauthError('invalid_grant', 'The grant is invalid, expired or revoked');
}
