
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

import { PurchasesService } from './purchases.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.guard';

import { CreatePurchaseDto } from './dto/create-purchase.dto';
import { UpdatePurchaseDto } from './dto/update-purchase.dto';
import { GetPurchasesDto } from './dto/get-purchases.dto';
import { ConfirmPurchaseDto } from './dto/confirm-purchase.dto';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('purchases')
@UseGuards(AuthGuard)
export class PurchasesController {
  constructor(
    private readonly purchasesService: PurchasesService,
  ) {}

  @Get()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  getPurchases(
    @Req() request: AuthenticatedRequest,
    @Query() query: GetPurchasesDto,
  ) {
    return this.purchasesService.getPurchases({
      enterpriseId: request.user.enterpriseId,
      query,
    });
  }

  @Get(':id')
  getPurchase(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) purchaseId: number,
  ) {
    return this.purchasesService.getPurchase({
      enterpriseId: request.user.enterpriseId,
      purchaseId,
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
  createPurchase(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreatePurchaseDto,
  ) {
    return this.purchasesService.createPurchase({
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
  updatePurchase(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) purchaseId: number,
    @Body() body: UpdatePurchaseDto,
  ) {
    return this.purchasesService.updatePurchase({
      enterpriseId: request.user.enterpriseId,
      updatedBy: request.user.sub,
      purchaseId,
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
confirmPurchase(
  @Req() request: AuthenticatedRequest,
  @Param('id', ParseIntPipe) purchaseId: number,
  @Body() body: ConfirmPurchaseDto,
) {
  return this.purchasesService.confirmPurchase({
    enterpriseId: request.user.enterpriseId,
    loginId: request.user.sub,
    purchaseId,
    body,
  });
}
}
