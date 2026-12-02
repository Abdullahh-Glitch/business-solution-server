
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

import { ServicesService } from './services.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.guard';

import { CreateServiceDto } from './dto/create-service.dto';
import { GetServicesDto } from './dto/get-services.dto';
import { UpdateServiceDto } from './dto/update-service.dto';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('services')
@UseGuards(AuthGuard)
export class ServicesController {
  constructor(private readonly servicesService: ServicesService) {}

  // Get services with search and pagination.
  @Get()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  getServices(
    @Req() request: AuthenticatedRequest,
    @Query() query: GetServicesDto,
  ) {
    return this.servicesService.getServices({
      enterpriseId: request.user.enterpriseId,
      query,
    });
  }

  // Get a single service with its associated products.
  @Get(':id')
  getServiceById(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) serviceId: number,
  ) {
    return this.servicesService.getServiceById({
      enterpriseId: request.user.enterpriseId,
      serviceId,
    });
  }

  // Create service.
  @Post()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  createService(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateServiceDto,
  ) {
    return this.servicesService.createService({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      body,
    });
  }

  // Update service.
  @Put(':id')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  updateService(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) serviceId: number,
    @Body() body: UpdateServiceDto,
  ) {
    return this.servicesService.updateService({
      enterpriseId: request.user.enterpriseId,
      updatedBy: request.user.sub,
      serviceId,
      body,
    });
  }
}
