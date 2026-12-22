import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthPrincipalService } from './auth-principal.service';

export interface JwtPayload {
  sub: string;
  role: string;
  /** Issued at, in seconds — added by the signer. */
  iat?: number;
}

export interface AuthenticatedUser {
  id: string;
  role: string;
}

const cookieExtractor = (req: Request): string | null => {
  return req?.cookies?.['access_token'] ?? null;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly principals: AuthPrincipalService) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new Error('JWT_SECRET environment variable is not set. Refusing to start.');
    }
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([cookieExtractor]),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    const principal = await this.principals.resolve(payload.sub, payload.iat);
    if (!principal) {
      throw new UnauthorizedException();
    }
    return principal;
  }
}
