import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Request } from 'express';
import {
  oauthAuthorizationDecisionSchema,
  oauthAuthorizationRequestSchema,
  type OauthAuthorizationRedirect,
  type OauthAuthorizationRequest,
} from '@fabxpert/shared/dto/mcp.dto';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../auth/jwt.strategy';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { OauthService } from './oauth.service';

/** What the consent page calls, with the admin's normal session cookie. */
@Controller('oauth/authorize')
@Roles('ADMIN')
export class OauthAuthorizeController {
  constructor(private readonly oauth: OauthService) {}

  /** Lets the page refuse a bad request before showing a consent screen. */
  @Post('check')
  @HttpCode(HttpStatus.OK)
  check(
    @Body(new ZodValidationPipe(oauthAuthorizationRequestSchema)) input: OauthAuthorizationRequest,
  ): { valid: true } {
    this.oauth.validateAuthorizationRequest(input);
    return { valid: true };
  }

  @Post('decision')
  @HttpCode(HttpStatus.OK)
  async decide(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<OauthAuthorizationRedirect> {
    // A cross-site HTML form cannot send JSON, so this keeps another site from
    // approving on the user's behalf. Checked before the body is validated,
    // which is why there is no validation pipe here: a pipe would answer first.
    if (!req.is('application/json')) {
      throw new UnsupportedMediaTypeException();
    }
    const parsed = oauthAuthorizationDecisionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('Validation failed');
    }

    const request = this.oauth.validateAuthorizationRequest(parsed.data);
    const redirectTo = parsed.data.approve
      ? await this.oauth.approve(user.id, request)
      : this.oauth.deny(request);
    return { redirectTo };
  }
}
