import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  CategoryDto,
  CreateProductDto,
  ProductListQuery,
  PublishDto,
  UpdateProductDto,
} from './products.dto';
import { ProductsService } from './products.service';

@ApiTags('products-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class ProductsAdminController {
  constructor(
    private readonly products: ProductsService,
    private readonly prisma: PrismaService,
  ) {}

  // ── categories ──
  @Get('product-categories')
  @RequirePermissions('products:view')
  async categories() {
    return {
      data: await this.prisma.productCategory.findMany({
        orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
      }),
    };
  }

  @Post('product-categories')
  @RequirePermissions('categories:manage')
  async createCategory(@Body() dto: CategoryDto, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.productCategory.create({
      data: {
        key: dto.key,
        name: dto.name,
        vertical: dto.vertical,
        parentId: dto.parentId,
        sortOrder: dto.sortOrder ?? 0,
        active: dto.active ?? true,
        attributeSchema: dto.attributeSchema ?? [],
      },
    });
    return { data: c, by: u.id };
  }

  @Put('product-categories/:id')
  @RequirePermissions('categories:manage')
  async updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CategoryDto) {
    return {
      data: await this.prisma.productCategory.update({
        where: { id },
        data: {
          name: dto.name,
          sortOrder: dto.sortOrder,
          active: dto.active,
          attributeSchema: dto.attributeSchema,
        },
      }),
    };
  }

  // ── products ──
  @Get('products')
  @RequirePermissions('products:view')
  list(@Query() q: ProductListQuery) {
    return this.products.list(q);
  }

  @Post('products')
  @RequirePermissions('products:create')
  async create(
    @Body() dto: CreateProductDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.create(dto, u.id, ci) };
  }

  @Get('products/:id')
  @RequirePermissions('products:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.products.get(id) };
  }

  @Get('products/:id/revisions')
  @RequirePermissions('products:view')
  async revisions(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.products.revisions(id) };
  }

  @Patch('products/:id')
  @RequirePermissions('products:edit')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.update(id, dto, u.id, ci) };
  }

  @Post('products/:id/submit')
  @HttpCode(200)
  @RequirePermissions('products:edit')
  async submit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.submit(id, u.id, ci) };
  }

  @Post('products/:id/publish')
  @HttpCode(200)
  @RequirePermissions('products:publish')
  @RequireStepUp()
  async publish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.publish(id, u.id, dto.publishAt, ci) };
  }

  @Post('products/:id/revise')
  @HttpCode(200)
  @RequirePermissions('products:publish')
  async revise(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.revise(id, u.id, ci) };
  }

  @Post('products/:id/enable')
  @HttpCode(200)
  @RequirePermissions('products:publish')
  async enable(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.setEnabled(id, true, u.id, ci) };
  }

  @Post('products/:id/disable')
  @HttpCode(200)
  @RequirePermissions('products:publish')
  async disable(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.setEnabled(id, false, u.id, ci) };
  }

  @Post('products/:id/archive')
  @HttpCode(200)
  @RequirePermissions('products:archive')
  @RequireStepUp()
  async archive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.archive(id, u.id, ci) };
  }

  @Post('products/:id/duplicate')
  @RequirePermissions('products:create')
  async duplicate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.products.duplicate(id, u.id, ci) };
  }
}
