import { Module } from '@nestjs/common';
import {
  CallbacksAdminController,
  MeCallbacksController,
  PublicCallbacksController,
} from './callbacks.controller';
import { CallbacksService } from './callbacks.service';
import {
  ChannelHealthController,
  ChannelPreferencesController,
  InboxController,
  PushSubscriptionController,
} from './channels.controller';
import { ReferralsController } from './referrals.controller';
import { ReferralsService } from './referrals.service';
import {
  MeReviewsController,
  PublicReviewsController,
  ReviewsAdminController,
} from './reviews.controller';
import { ReviewsService } from './reviews.service';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';

/** Customer experience: application tracker, callbacks, channel preferences/inbox/push, reviews & Q&A, referrals (PRD E7/E8/E11). */
@Module({
  controllers: [
    TrackerController,
    PublicCallbacksController,
    MeCallbacksController,
    CallbacksAdminController,
    ChannelPreferencesController,
    PushSubscriptionController,
    InboxController,
    ChannelHealthController,
    PublicReviewsController,
    MeReviewsController,
    ReviewsAdminController,
    ReferralsController,
  ],
  providers: [TrackerService, CallbacksService, ReviewsService, ReferralsService],
  exports: [ReferralsService, CallbacksService],
})
export class CxModule {}
