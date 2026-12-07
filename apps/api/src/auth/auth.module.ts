import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthPrincipalService } from './auth-principal.service';
import { AuthService } from './auth.service';
import { AuthUserCache } from './auth-user-cache.service';
import { JwtStrategy } from './jwt.strategy';
import { SessionRevocationService } from './session-revocation.service';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret) {
          throw new Error('JWT_SECRET environment variable is not set. Refusing to start.');
        }
        return {
          secret,
          // expiresIn is set per-token at sign time in AuthService (remember-me vs session).
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthPrincipalService,
    AuthUserCache,
    JwtStrategy,
    SessionRevocationService,
  ],
  exports: [AuthService, AuthPrincipalService, AuthUserCache, SessionRevocationService],
})
export class AuthModule {}
