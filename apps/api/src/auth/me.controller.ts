import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';
import { SessionGuard, type SignedInRequest } from './session.guard.js';

@Controller('me')
@UseGuards(SessionGuard)
export class MeController {
  @Get()
  @Header('Cache-Control', 'no-store')
  show(@Req() request: SignedInRequest) {
    const { id, name, image } = request.user;
    return { id, name, image };
  }
}
