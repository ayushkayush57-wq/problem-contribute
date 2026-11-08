import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CxModule } from '../cx/cx.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { ProductsModule } from '../products/products.module';
import { ChatbotAdminController } from './chatbot.admin.controller';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { KnowledgeService } from './knowledge.service';
import { ChatTools } from './tools';

/** Grounded virtual assistant (wave 2, agent E): knowledge base, chat sessions, guardrails, admin console. */
@Module({
  imports: [AuthModule, ProductsModule, DiscoveryModule, CxModule],
  controllers: [ChatController, ChatbotAdminController],
  providers: [KnowledgeService, ChatService, ChatTools],
  exports: [KnowledgeService, ChatService],
})
export class ChatbotModule {}
