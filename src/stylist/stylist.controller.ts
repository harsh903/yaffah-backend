import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ZodPipe } from '../common/access.js';
import { StylistService } from './stylist.service.js';
import { Ask, type AskInput } from './types.js';

@Controller('stylist')
export class StylistController {
  constructor(@Inject(StylistService) private readonly stylist: StylistService) {}

  @Post()
  @HttpCode(200)
  ask(@Body(new ZodPipe(Ask)) body: AskInput) { return this.stylist.ask(body); }
}
