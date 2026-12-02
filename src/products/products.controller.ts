import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
  Param,
  ParseIntPipe,
  Put,
} from '@nestjs/common';

import type { Request } from 'express';

import { ProductsService } from './products.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.guard';

import { CreateProductDto } from './dto/create-product.dto';
import { GetProductsDto } from './dto/get-products.dto';
import { UpdateProductDto } from './dto/update-product.dto';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('products')
@UseGuards(AuthGuard)
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  // Get product categories.
  @Get('categories')
  getCategories(@Req() request: AuthenticatedRequest) {
    return this.productsService.getCategories(request.user.enterpriseId);
  }

  // Get products with filters and pagination.
  @Get()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  getProducts(
    @Req() request: AuthenticatedRequest,
    @Query() query: GetProductsDto,
  ) {
    return this.productsService.getProducts({
      enterpriseId: request.user.enterpriseId,
      query,
    });
  }

  // Create product.
  @Post()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  createProduct(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateProductDto,
  ) {
    return this.productsService.createProduct({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      body,
    });
  }

  // Update product.
  @Put(':id')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  updateProduct(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) productId: number,
    @Body() body: UpdateProductDto,
  ) {
    return this.productsService.updateProduct({
      enterpriseId: request.user.enterpriseId,
      updatedBy: request.user.sub,
      productId,
      body,
    });
  }
}
