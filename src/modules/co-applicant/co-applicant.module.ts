import { Module } from '@nestjs/common';
import { CoApplicantController, CoApplicantInviteController } from './co-applicant.controller';
import { CoApplicantService } from './co-applicant.service';

@Module({
  controllers: [CoApplicantController, CoApplicantInviteController],
  providers: [CoApplicantService],
  exports: [CoApplicantService],
})
export class CoApplicantModule {}
