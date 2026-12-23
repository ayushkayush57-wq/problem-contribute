import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientCtx, ClientInfo, Public } from '../../common/decorators/auth.decorators';
import {
  CreateQuoteDto,
  QuoteResultsQuery,
  SelectQuoteDto,
  VehicleLookupDto,
} from './insurance-quotes.dto';
import { InsuranceQuotesService } from './insurance-quotes.service';

const createLimit = (): number => Number(process.env.THROTTLE_QUOTE_PER_MINUTE ?? 20);
const readLimit = (): number => Number(process.env.THROTTLE_QUOTE_READ_PER_MINUTE ?? 240);

/**
 * Public, anonymous quote journey. Access to one request's results is by an unguessable bearer token returned
 * at creation (header `X-Quote-Token`); a wrong or missing token is indistinguishable from "not found".
 */
@ApiTags('insurance-quotes')
@Controller({ path: 'insurance', version: '1' })
export class InsuranceQuotesController {
  constructor(private readonly quotes: InsuranceQuotesService) {}

  @Public()
  @Post('quotes')
  @HttpCode(202)
  @Throttle({ default: { limit: createLimit, ttl: 60_000 } })
  async create(@Body() dto: CreateQuoteDto, @ClientInfo() ci: ClientCtx) {
    return { data: await this.quotes.create(dto, ci) };
  }

  @Public()
  @Get('quotes-availability')
  @Throttle({ default: { limit: readLimit, ttl: 60_000 } })
  async availability() {
    return { data: await this.quotes.availability() };
  }

  @Public()
  @Get('quotes/:publicId')
  @Throttle({ default: { limit: readLimit, ttl: 60_000 } })
  async results(
    @Param('publicId') publicId: string,
    @Headers('x-quote-token') token: string | undefined,
    @Query() q: QuoteResultsQuery,
  ) {
    return { data: await this.quotes.results(publicId, token, q) };
  }

  @Public()
  @Post('quotes/:publicId/select')
  @HttpCode(201)
  @Throttle({ default: { limit: createLimit, ttl: 60_000 } })
  async select(
    @Param('publicId') publicId: string,
    @Headers('x-quote-token') token: string | undefined,
    @Body() dto: SelectQuoteDto,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.quotes.select(publicId, token, dto, ci) };
  }

  @Public()
  @Post('vehicle-lookup')
  @HttpCode(200)
  @Throttle({ default: { limit: createLimit, ttl: 60_000 } })
  async vehicle(@Body() dto: VehicleLookupDto) {
    return { data: await this.quotes.lookupVehicle(dto.vertical, dto.registrationNumber) };
  }
}
