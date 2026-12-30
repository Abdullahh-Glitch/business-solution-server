
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';

import type { Request } from 'express';

import { SalesService } from './sales.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.guard';

import { CreateSaleDto } from './dto/create-sale.dto';
import { UpdateSaleDto } from './dto/update-sale.dto';
import { GetSalesDto } from './dto/get-sales.dto';
import { ConfirmSaleDto } from './dto/confirm-sale.dto';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('sales')
@UseGuards(AuthGuard)
export class SalesController {
  constructor(
    private readonly salesService: SalesService,
  ) {}

  @Get()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  getSales(
    @Req() request: AuthenticatedRequest,
    @Query() query: GetSalesDto,
  ) {
    return this.salesService.getSales({
      enterpriseId: request.user.enterpriseId,
      query,
    });
  }

  @Get(':id')
  getSale(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) saleId: number,
  ) {
    return this.salesService.getSale({
      enterpriseId: request.user.enterpriseId,
      saleId,
    });
  }

  @Post()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  createSale(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateSaleDto,
  ) {
    return this.salesService.createSale({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      body,
    });
  }

  @Put(':id')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  updateSale(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) saleId: number,
    @Body() body: UpdateSaleDto,
  ) {
    return this.salesService.updateSale({
      enterpriseId: request.user.enterpriseId,
      updatedBy: request.user.sub,
      saleId,
      body,
    });
  }

  @Post(':id/confirm')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  confirmSale(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) saleId: number,
    @Body() body: ConfirmSaleDto,
  ) {
    return this.salesService.confirmSale({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      saleId,
      body,
    });
  }
}
