import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { TrackerService } from './tracker.service';

@ApiTags('me-applications')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me', version: '1' })
export class TrackerController {
  constructor(private readonly tracker: TrackerService) {}

  @Get('applications')
  async list(@CurrentUser() u: AuthUser) {
    return { data: await this.tracker.list(u.id) };
  }

  @Get('applications/:id')
  async detail(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.tracker.detail(u.id, id) };
  }

  /** Open work items across the customer's applications (documents to upload, questions to answer, reviews to write). */
  @Get('tasks')
  async tasks(@CurrentUser() u: AuthUser) {
    return { data: await this.tracker.tasks(u.id) };
  }
}
