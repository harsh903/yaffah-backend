import { Controller, Get, Inject } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { CatalogueService } from './catalogue.service.js';

@Controller()
@SkipThrottle()
export class CatalogueController {
  constructor(@Inject(CatalogueService) private readonly catalogue: CatalogueService) {}

  @Get('catalogue')
  async list() {
    const c = await this.catalogue.get();
    return { source: c.source, products: c.products.map(({ variants, ...p }) => p) };
  }

  @Get('health')
  health() { return { ok: true }; }
}
